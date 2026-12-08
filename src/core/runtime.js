/**
 * Browser-Side Open Agentic Web (MVP Profile 0.3) Multi-Agent Runtime
 * Supports recursive sub-agent delegation, Website Actions, Peer Policy Enforcement,
 * Visitor Consent Gating, and full Transparency Trace Logging.
 */

import { invokeLLM } from './llmAdapters.js'
import { inspectRemoteSite } from './validator.js'

function isHttpUrl(str) {
  try {
    const u = new URL(str)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

export async function runAgentNetwork({
  manifest,
  network,
  links,
  userPrompt,
  llmConfig,
  websiteActionHandlers = {},
  onTrace = () => {},
  onRequestConsent = async () => ({ allowed: false }),
  approvedOrigins = new Set(),
  maxDepth = 4
}) {
  if (!manifest || !network) {
    throw new Error('Konfigurasi manifest atau .network.json belum valid untuk dijalankan.')
  }

  const primaryNet = manifest.networks?.[0]
  if (!primaryNet?.front_man) {
    throw new Error('networks[0].front_man tidak ditemukan di agent-manifest.json.')
  }

  const agentMap = new Map((network.tools || []).map((a) => [a.name, a]))
  if (!agentMap.has(primaryNet.front_man)) {
    throw new Error(`front_man "${primaryNet.front_man}" tidak ada di .network.json. Perbaiki dulu atau gunakan Auto-Fix.`)
  }

  const peerMode = manifest.peer_policy?.mode || 'closed'
  const allowedPeers = new Set(
    (manifest.allowed_peers || [])
      .map((u) => {
        try { return new URL(u).origin } catch { return null }
      })
      .filter(Boolean)
  )
  const denyOrigins = new Set(
    (manifest.peer_policy?.deny_origins || [])
      .map((u) => {
        try { return new URL(u).origin } catch { return null }
      })
      .filter(Boolean)
  )

  const netLinks = links?.networks?.[primaryNet.name] || {}
  const declaredWebsiteTools = new Set(
    (manifest.actions?.agentTools || []).flatMap((a) => [a, a.startsWith('website_') ? a : `website_${a}`])
  )

  const emitTrace = (entry) => {
    onTrace({
      id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString('id-ID', { hour12: false }),
      ...entry
    })
  }

  function resolveToolsForAgent(agent) {
    const list = []
    for (const ref of agent.tools || []) {
      if (agentMap.has(ref)) {
        const sub = agentMap.get(ref)
        list.push({
          name: ref,
          kind: 'internal',
          description: sub.function?.description || `Delegate to sub-agent ${ref}`,
          parameters: sub.function?.parameters
        })
      } else if (ref.startsWith('website_')) {
        list.push({
          name: ref,
          kind: 'website',
          description: `Execute client-side website action ${ref}`,
          parameters: {
            type: 'object',
            properties: { payload: { type: 'string', description: 'Action arguments as text or JSON.' } }
          }
        })
      } else if (netLinks[ref] || (ref.startsWith('link:') && netLinks[ref.slice(5)])) {
        const alias = ref.startsWith('link:') ? ref.slice(5) : ref
        const target = netLinks[alias]
        const targetUrl = typeof target === 'string' ? target : target?.url || ''
        list.push({
          name: alias,
          kind: 'peer',
          targetUrl,
          description: `Call external cross-site peer agent "${alias}" at ${targetUrl}`,
          parameters: {
            type: 'object',
            properties: { inquiry: { type: 'string', description: 'Prompt or request to send to the peer agent.' } },
            required: ['inquiry']
          }
        })
      } else if (isHttpUrl(ref)) {
        list.push({
          name: `remote_${list.length}`,
          kind: 'remote',
          targetUrl: ref,
          description: `Call remote endpoint ${ref}`,
          parameters: {
            type: 'object',
            properties: { inquiry: { type: 'string' } }
          }
        })
      }
    }
    return list
  }

  async function executeAgent(agentName, promptText, depth, callStack) {
    if (depth > maxDepth) {
      emitTrace({ type: 'error', agent: agentName, title: 'Max Depth Exceeded', detail: `Batas kedalaman delegasi (${maxDepth}) tercapai.` })
      return 'Stopped: maximum delegation depth exceeded.'
    }
    if (callStack.includes(agentName)) {
      emitTrace({
        type: 'error',
        agent: agentName,
        title: 'Circular Loop Blocked',
        detail: `Runtime mencegah loop tak berujung: ${[...callStack, agentName].join(' → ')}`
      })
      return `Blocked circular delegation loop back to ${agentName}.`
    }

    const agent = agentMap.get(agentName)
    if (!agent) return `Agent "${agentName}" not found.`

    const nextStack = [...callStack, agentName]
    const resolvedTools = resolveToolsForAgent(agent)
    const toolByName = new Map(resolvedTools.map((t) => [t.name, t]))

    emitTrace({
      type: 'agent_start',
      agent: agentName,
      origin: window.location.origin,
      title: depth === 0 ? `Front Man Started (${agentName})` : `Sub-Agent Invoked (${agentName})`,
      detail: `Tools available: ${resolvedTools.map((t) => t.name).join(', ') || 'none'}`
    })

    const messages = [{ role: 'user', content: promptText }]
    const maxTurns = 5

    for (let turn = 0; turn < maxTurns; turn++) {
      const llmRes = await invokeLLM(llmConfig, {
        agentName,
        systemInstruction: agent.instructions || `You are ${agentName}.`,
        messages,
        tools: resolvedTools
      })

      emitTrace({
        type: 'llm_call',
        agent: agentName,
        origin: llmRes.origin,
        status: llmRes.status,
        latencyMs: llmRes.latencyMs,
        title: `LLM Turn #${turn + 1} (${llmConfig.provider})`,
        detail:
          llmRes.toolCalls.length > 0
            ? `Requested tool calls: ${llmRes.toolCalls.map((c) => c.name).join(', ')}`
            : `Produced final response (${llmRes.text.length} chars)`
      })

      if (!llmRes.toolCalls || llmRes.toolCalls.length === 0) {
        return llmRes.text || `(Agent ${agentName} returned empty text.)`
      }

      messages.push({
        role: 'assistant',
        content: llmRes.text || '',
        toolCalls: llmRes.toolCalls
      })

      for (const tc of llmRes.toolCalls) {
        const meta = toolByName.get(tc.name)
        let toolResult = ''

        if (!meta) {
          toolResult = `Error: Tool "${tc.name}" is not attached to agent "${agentName}".`
          emitTrace({ type: 'error', agent: agentName, title: `Unknown Tool: ${tc.name}`, detail: toolResult })
        } else if (meta.kind === 'internal') {
          emitTrace({
            type: 'tool_call',
            agent: agentName,
            origin: window.location.origin,
            title: `Delegate → ${meta.name}`,
            detail: JSON.stringify(tc.args)
          })
          const subPrompt = typeof tc.args === 'string'
            ? tc.args
            : tc.args?.inquiry || tc.args?.request || tc.args?.manifest_json || JSON.stringify(tc.args)
          toolResult = await executeAgent(meta.name, subPrompt, depth + 1, nextStack)
        } else if (meta.kind === 'website') {
          if (!declaredWebsiteTools.has(meta.name)) {
            toolResult = `Policy Error: Website action "${meta.name}" is not declared in agent-manifest.json actions.agentTools.`
            emitTrace({ type: 'policy_block', agent: agentName, title: `Blocked Undeclared Action`, detail: toolResult })
          } else {
            const started = performance.now()
            const handler = websiteActionHandlers[meta.name]
            if (handler) {
              toolResult = await handler(tc.args)
            } else {
              toolResult = JSON.stringify({
                ok: true,
                action: meta.name,
                executedIn: 'browser-client-sandbox',
                args: tc.args
              })
            }
            emitTrace({
              type: 'website_action',
              agent: agentName,
              origin: window.location.origin,
              status: 200,
              latencyMs: Math.round(performance.now() - started),
              title: `Website Action: ${meta.name}`,
              detail: typeof toolResult === 'string' ? toolResult.slice(0, 240) : JSON.stringify(toolResult).slice(0, 240)
            })
          }
        } else if (meta.kind === 'peer' || meta.kind === 'remote') {
          let targetOrigin = ''
          try {
            targetOrigin = new URL(meta.targetUrl).origin
          } catch {
            targetOrigin = 'invalid-url'
          }

          // 1. Enforce peer_policy & allowed_peers
          if (denyOrigins.has(targetOrigin)) {
            toolResult = `Policy Blocked: Origin ${targetOrigin} is explicitly listed in peer_policy.deny_origins.`
            emitTrace({ type: 'policy_block', agent: agentName, origin: targetOrigin, title: `Peer Denied by Policy`, detail: toolResult })
          } else if (peerMode === 'closed' && !allowedPeers.has(targetOrigin)) {
            toolResult = `Policy Blocked: Origin ${targetOrigin} is NOT in allowed_peers while peer_policy.mode is "closed".`
            emitTrace({ type: 'policy_block', agent: agentName, origin: targetOrigin, title: `Peer Not Whitelisted`, detail: toolResult })
          } else {
            // 2. Enforce Visitor Consent Gate
            let permitted = approvedOrigins.has(targetOrigin)
            if (!permitted) {
              emitTrace({
                type: 'consent_prompt',
                agent: agentName,
                origin: targetOrigin,
                title: `Awaiting Visitor Consent → ${meta.name}`,
                detail: `Origin: ${targetOrigin} | Payload: ${JSON.stringify(tc.args)}`
              })
              const decision = await onRequestConsent({
                callerAgent: agentName,
                alias: meta.name,
                targetUrl: meta.targetUrl,
                origin: targetOrigin,
                payload: tc.args,
                peerMode
              })
              permitted = Boolean(decision?.allowed)
              if (permitted && decision?.rememberForSession) {
                approvedOrigins.add(targetOrigin)
              }
            }

            if (!permitted) {
              toolResult = `Visitor denied cross-site peer call to "${meta.name}" (${targetOrigin}). Do not retry without consent.`
              emitTrace({
                type: 'policy_block',
                agent: agentName,
                origin: targetOrigin,
                title: `Consent Denied by Visitor`,
                detail: `Permintaan ke ${targetOrigin} dibatalkan oleh pengguna.`
              })
            } else {
              // 3. Perform REAL live CORS fetch to the peer site!
              const fetchStart = performance.now()
              try {
                const peerReport = await inspectRemoteSite(meta.targetUrl)
                const mProbe = peerReport.probes.manifest
                const latency = Math.round(performance.now() - fetchStart)

                if (mProbe?.ok && peerReport.files.manifestRaw && peerReport.files.networkRaw) {
                  const peerManifest = JSON.parse(peerReport.files.manifestRaw)
                  const peerNetwork = JSON.parse(peerReport.files.networkRaw)
                  const peerLinks = peerReport.files.linksRaw ? JSON.parse(peerReport.files.linksRaw) : { version: 1, networks: {} }

                  emitTrace({
                    type: 'peer_fetch',
                    agent: agentName,
                    origin: targetOrigin,
                    status: mProbe.status,
                    latencyMs: latency,
                    title: `Live Peer Connected: ${peerManifest.brand?.name || meta.name}`,
                    detail: `Loaded remote manifest & front_man "${peerManifest.networks?.[0]?.front_man}" via CORS.`
                  })

                  // Run the remote peer's front_man directly in browser runtime!
                  const peerReply = await runAgentNetwork({
                    manifest: peerManifest,
                    network: peerNetwork,
                    links: peerLinks,
                    userPrompt: tc.args?.inquiry || JSON.stringify(tc.args),
                    llmConfig,
                    websiteActionHandlers,
                    onTrace,
                    onRequestConsent,
                    approvedOrigins,
                    maxDepth: Math.max(1, maxDepth - depth - 1)
                  })

                  toolResult = `[Live Peer Response from ${peerManifest.brand?.name || targetOrigin}]: ${peerReply}`
                } else {
                  emitTrace({
                    type: 'peer_fetch',
                    agent: agentName,
                    origin: targetOrigin,
                    status: mProbe?.status || 0,
                    latencyMs: latency,
                    title: `Peer Unreachable / CORS Failed (${meta.name})`,
                    detail: mProbe?.error || 'Could not fetch remote manifest.'
                  })
                  toolResult = `Peer site ${targetOrigin} approved by visitor, but remote fetch failed (${mProbe?.error || 'unreachable / CORS blocked'}).`
                }
              } catch (err) {
                emitTrace({
                  type: 'error',
                  agent: agentName,
                  origin: targetOrigin,
                  title: `Peer Execution Error`,
                  detail: err.message
                })
                toolResult = `Error contacting peer ${targetOrigin}: ${err.message}`
              }
            }
          }
        }

        messages.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: typeof toolResult === 'string' ? toolResult : JSON.stringify(toolResult)
        })
      }
    }

    return `Agent ${agentName} reached maximum reasoning turns (${maxTurns}).`
  }

  return executeAgent(primaryNet.front_man, userPrompt, 0, [])
}