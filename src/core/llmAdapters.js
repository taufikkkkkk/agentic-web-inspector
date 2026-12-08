/**
 * Client-Side BYOK LLM Adapters (Gemini, OpenAI, OpenRouter) + Deterministic Simulator
 * API keys stay strictly inside browser memory / sessionStorage and never hit a custom backend.
 */

function normalizeToolParams(rawParams) {
  if (rawParams && rawParams.type === 'object' && rawParams.properties && Object.keys(rawParams.properties).length > 0) {
    return rawParams
  }
  return {
    type: 'object',
    properties: {
      request: {
        type: 'string',
        description: 'Task, question, or payload to pass to this tool.'
      }
    },
    required: ['request']
  }
}

export async function callGemini({ apiKey, model, systemInstruction, messages, tools }) {
  if (!apiKey?.trim()) throw new Error('API Key Gemini belum diisi.')
  const modelName = (model || 'gemini-2.5-flash').trim()
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`

  const contents = messages.map((m) => {
    if (m.role === 'user') {
      return { role: 'user', parts: [{ text: m.content }] }
    }
    if (m.role === 'assistant') {
      const parts = []
      if (m.content) parts.push({ text: m.content })
      if (Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          parts.push({ functionCall: { name: tc.name, args: tc.args || {} } })
        }
      }
      return { role: 'model', parts }
    }
    if (m.role === 'tool') {
      return {
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: m.name,
              response: { result: m.content }
            }
          }
        ]
      }
    }
    return { role: 'user', parts: [{ text: String(m.content || '') }] }
  })

  const body = {
    systemInstruction: { parts: [{ text: systemInstruction || 'You are a helpful agent.' }] },
    contents,
    generationConfig: { temperature: 0.2 }
  }

  if (tools && tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description || `Invoke ${t.name}`,
          parameters: normalizeToolParams(t.parameters)
        }))
      }
    ]
  }

  const startedAt = performance.now()
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  const latencyMs = Math.round(performance.now() - startedAt)
  const data = await res.json().catch(() => ({}))

  if (!res.ok) {
    throw new Error(`Gemini API HTTP ${res.status}: ${data?.error?.message || res.statusText}`)
  }

  const parts = data?.candidates?.[0]?.content?.parts || []
  const textParts = parts.filter((p) => typeof p.text === 'string').map((p) => p.text)
  const toolCalls = parts
    .filter((p) => p.functionCall)
    .map((p, i) => ({
      id: `gem_tc_${Date.now()}_${i}`,
      name: p.functionCall.name,
      args: p.functionCall.args || {}
    }))

  return {
    text: textParts.join('\n').trim(),
    toolCalls,
    latencyMs,
    status: res.status,
    origin: 'https://generativelanguage.googleapis.com'
  }
}

export async function callOpenAICompatible({ provider, apiKey, model, systemInstruction, messages, tools }) {
  if (!apiKey?.trim()) throw new Error(`API Key ${provider} belum diisi.`)
  const isOpenRouter = provider === 'openrouter'
  const endpoint = isOpenRouter
    ? 'https://openrouter.ai/api/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions'

  const modelName = (model || (isOpenRouter ? 'google/gemini-2.5-flash' : 'gpt-4o-mini')).trim()

  const formattedMessages = [
    { role: 'system', content: systemInstruction || 'You are a helpful agent.' }
  ]

  for (const m of messages) {
    if (m.role === 'user') {
      formattedMessages.push({ role: 'user', content: m.content })
    } else if (m.role === 'assistant') {
      const msg = { role: 'assistant', content: m.content || null }
      if (Array.isArray(m.toolCalls) && m.toolCalls.length > 0) {
        msg.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args || {})
          }
        }))
      }
      formattedMessages.push(msg)
    } else if (m.role === 'tool') {
      formattedMessages.push({
        role: 'tool',
        tool_call_id: m.toolCallId,
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
      })
    }
  }

  const body = {
    model: modelName,
    temperature: 0.2,
    messages: formattedMessages
  }

  if (tools && tools.length > 0) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || `Invoke ${t.name}`,
        parameters: normalizeToolParams(t.parameters)
      }
    }))
  }

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey.trim()}`
  }
  if (isOpenRouter) {
    headers['HTTP-Referer'] = window.location.origin
    headers['X-Title'] = 'Agentic Web Inspector'
  }

  const startedAt = performance.now()
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  })
  const latencyMs = Math.round(performance.now() - startedAt)
  const data = await res.json().catch(() => ({}))

  if (!res.ok) {
    throw new Error(`${provider} API HTTP ${res.status}: ${data?.error?.message || res.statusText}`)
  }

  const choice = data?.choices?.[0]?.message || {}
  const toolCalls = (choice.tool_calls || []).map((tc) => {
    let parsedArgs = {}
    try {
      parsedArgs = JSON.parse(tc.function?.arguments || '{}')
    } catch {
      parsedArgs = { raw: tc.function?.arguments }
    }
    return {
      id: tc.id,
      name: tc.function?.name,
      args: parsedArgs
    }
  })

  return {
    text: (choice.content || '').trim(),
    toolCalls,
    latencyMs,
    status: res.status,
    origin: new URL(endpoint).origin
  }
}

/**
 * Deterministic Offline Simulator:
 * Lets judges & developers test multi-agent hops, Website Actions, Trace Logs,
 * and the real Cross-Site Peer Consent Modal before entering a real API key.
 */
export async function callSimulator({ agentName, messages, tools }) {
  const startedAt = performance.now()
  await new Promise((r) => setTimeout(r, 260))

  const lastMsg = messages[messages.length - 1]
  const userText = (messages.find((m) => m.role === 'user')?.content || '').toLowerCase()
  const calledNames = new Set(messages.filter((m) => m.role === 'tool').map((m) => m.name))
  const available = new Map((tools || []).map((t) => [t.name, t]))

  // Turn 1..N tool planning
  if (lastMsg?.role === 'user' || lastMsg?.role === 'tool') {
    // 1. Inspector suite workflow
    if (available.has('website_inspect_current_workspace') && !calledNames.has('website_inspect_current_workspace')) {
      return {
        text: '',
        toolCalls: [{ id: `sim_${Date.now()}`, name: 'website_inspect_current_workspace', args: { request: userText } }],
        latencyMs: Math.round(performance.now() - startedAt),
        status: 200,
        origin: 'local://simulator'
      }
    }

    if (available.has('manifest_auditor') && !calledNames.has('manifest_auditor')) {
      const prevTool = messages.find((m) => m.role === 'tool' && m.name === 'website_inspect_current_workspace')
      return {
        text: '',
        toolCalls: [
          {
            id: `sim_${Date.now()}`,
            name: 'manifest_auditor',
            args: { manifest_json: prevTool?.content || 'current_workspace' }
          }
        ],
        latencyMs: Math.round(performance.now() - startedAt),
        status: 200,
        origin: 'local://simulator'
      }
    }

    const wantsFix = /fix|perbaik|patch|auto|repair|benerin/.test(userText)
    if (wantsFix && available.has('config_fixer') && !calledNames.has('config_fixer')) {
      return {
        text: '',
        toolCalls: [
          {
            id: `sim_${Date.now()}`,
            name: 'config_fixer',
            args: { issues_summary: 'Fix all detected MVP 0.3 errors', target_file: 'agent-manifest.json' }
          }
        ],
        latencyMs: Math.round(performance.now() - startedAt),
        status: 200,
        origin: 'local://simulator'
      }
    }

    if (available.has('website_apply_json_patch') && !calledNames.has('website_apply_json_patch')) {
      return {
        text: '',
        toolCalls: [
          {
            id: `sim_${Date.now()}`,
            name: 'website_apply_json_patch',
            args: { target_file: 'all', mode: 'auto_fix_mvp_0_3' }
          }
        ],
        latencyMs: Math.round(performance.now() - startedAt),
        status: 200,
        origin: 'local://simulator'
      }
    }

    // 2. Cross-site peer & travel demo workflow
    const peerTools = (tools || []).filter((t) => t.kind === 'peer' || t.kind === 'remote')
    const internalTools = (tools || []).filter((t) => t.kind === 'internal')
    const webTools = (tools || []).filter((t) => t.kind === 'website')

    if (internalTools.length > 0 && !calledNames.has(internalTools[0].name)) {
      return {
        text: '',
        toolCalls: [
          {
            id: `sim_${Date.now()}`,
            name: internalTools[0].name,
            args: { request: userText || 'Handle delegated sub-task' }
          }
        ],
        latencyMs: Math.round(performance.now() - startedAt),
        status: 200,
        origin: 'local://simulator'
      }
    }

    if (webTools.length > 0 && !calledNames.has(webTools[0].name)) {
      return {
        text: '',
        toolCalls: [
          {
            id: `sim_${Date.now()}`,
            name: webTools[0].name,
            args: { item: userText || 'demo_action_payload' }
          }
        ],
        latencyMs: Math.round(performance.now() - startedAt),
        status: 200,
        origin: 'local://simulator'
      }
    }

    if (peerTools.length > 0) {
      // Prefer localhost peer first if present so live CORS fetch succeeds cleanly in dev
      const preferredPeer =
        peerTools.find((p) => (p.targetUrl || '').includes('localhost')) || peerTools[0]
      if (!calledNames.has(preferredPeer.name)) {
        return {
          text: '',
          toolCalls: [
            {
              id: `sim_${Date.now()}`,
              name: preferredPeer.name,
              args: { inquiry: userText || 'Cross-site peer verification request' }
            }
          ],
          latencyMs: Math.round(performance.now() - startedAt),
          status: 200,
          origin: 'local://simulator'
        }
      }
    }
  }

  // Final grounded synthesis from tool outputs
  const toolOutputs = messages.filter((m) => m.role === 'tool')
  if (toolOutputs.length === 0) {
    return {
      text: `[${agentName} • Simulator] Permintaan diterima: "${messages.find((m) => m.role === 'user')?.content || ''}". Tidak ada tool tambahan yang perlu dipanggil di node ini.`,
      toolCalls: [],
      latencyMs: Math.round(performance.now() - startedAt),
      status: 200,
      origin: 'local://simulator'
    }
  }

  const summaryLines = toolOutputs.map((t) => {
    const snippet = typeof t.content === 'string' ? t.content.slice(0, 260) : JSON.stringify(t.content).slice(0, 260)
    return `• ${t.name}: ${snippet}`
  })

  return {
    text: `[${agentName}] Eksekusi selesai berdasarkan hasil tool:\n${summaryLines.join('\n')}`,
    toolCalls: [],
    latencyMs: Math.round(performance.now() - startedAt),
    status: 200,
    origin: 'local://simulator'
  }
}

export async function invokeLLM(config, payload) {
  if (config.provider === 'gemini') return callGemini({ ...config, ...payload })
  if (config.provider === 'openai' || config.provider === 'openrouter') {
    return callOpenAICompatible({ ...config, ...payload })
  }
  return callSimulator(payload)
}