#!/usr/bin/env node
/**
 * Open Agentic Web (MVP Profile 0.3) Zero-Dependency Community CLI Validator
 * Usage:
 *   node community-helper/check-agent-web.mjs ./public
 *   node community-helper/check-agent-web.mjs [https://your-agent-site.pages.dev](https://your-agent-site.pages.dev)
 */

import fs from 'node:fs'
import path from 'node:path'

const target = process.argv[2]
if (!target) {
  console.log('Usage:\n  node check-agent-web.mjs ./public\n  node check-agent-web.mjs [https://your-site.example.com](https://your-site.example.com)')
  process.exit(1)
}

const isRemote = /^https?:\/\//i.test(target)
const errors = []
const warnings = []
const passes = []

const SECRET_REGEXES = [
  /AIza[0-9A-Za-z\-_]{20,}/,
  /\bsk-[a-zA-Z0-9\-_]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/
]

async function readResource(relPath, base) {
  if (isRemote) {
    const cleanBase = base.replace(/\/agent-manifest\.json$/i, '').replace(/\/+$/, '')
    const url = new URL(relPath, `${cleanBase}/`).toString()
    const res = await fetch(url)
    const acao = res.headers.get('access-control-allow-origin')
    const text = await res.text()
    return { ok: res.ok, status: res.status, acao, text, location: url }
  } else {
    const fullPath = path.resolve(base, relPath.replace(/^\.\//, ''))
    if (!fs.existsSync(fullPath)) {
      return { ok: false, status: 404, acao: null, text: '', location: fullPath }
    }
    return { ok: true, status: 200, acao: 'local-file', text: fs.readFileSync(fullPath, 'utf8'), location: fullPath }
  }
}

async function main() {
  console.log(`\n=== Open Agentic Web MVP 0.3 Validator ===`)
  console.log(`Target: ${target}\n`)

  const mRes = await readResource('agent-manifest.json', target)
  if (!mRes.ok) {
    errors.push(`Cannot read agent-manifest.json at ${mRes.location} (HTTP ${mRes.status})`)
    return finish()
  }
  passes.push(`Loaded agent-manifest.json (${mRes.location})`)

  if (isRemote) {
    if (mRes.acao === '*' || mRes.acao) {
      passes.push(`CORS header present: Access-Control-Allow-Origin: ${mRes.acao}`)
    } else {
      errors.push('Missing Access-Control-Allow-Origin header on agent-manifest.json')
    }
  }

  for (const rx of SECRET_REGEXES) {
    if (rx.test(mRes.text)) {
      errors.push('Detected potential leaked API key / secret token inside agent-manifest.json!')
    }
  }

  let manifest
  try {
    manifest = JSON.parse(mRes.text)
  } catch (e) {
    errors.push(`Invalid JSON in agent-manifest.json: ${e.message}`)
    return finish()
  }

  if (manifest.spec_version === '0.3') passes.push('spec_version is "0.3"')
  else warnings.push(`spec_version is "${manifest.spec_version || 'missing'}", recommended "0.3"`)

  const primaryNet = manifest.networks?.[0]
  if (!primaryNet?.name || !primaryNet?.front_man || !primaryNet?.hocon) {
    errors.push('networks[0] must define name, front_man, and hocon')
    return finish()
  }
  passes.push(`Primary network "${primaryNet.name}" -> front_man "${primaryNet.front_man}"`)

  const peerMode = manifest.peer_policy?.mode
  if (peerMode === 'closed' || peerMode === 'open') {
    passes.push(`peer_policy.mode is "${peerMode}"`)
  } else {
    errors.push(`Invalid peer_policy.mode ("${peerMode || 'missing'}"). Must be "closed" or "open".`)
  }

  const allowedPeers = new Set(
    (manifest.allowed_peers || [])
      .map((u) => { try { return new URL(u).origin } catch { return null } })
      .filter(Boolean)
  )

  const nRes = await readResource(primaryNet.hocon, target)
  if (!nRes.ok) {
    errors.push(`Cannot load network file "${primaryNet.hocon}" (${nRes.location})`)
    return finish()
  }
  passes.push(`Loaded network file (${primaryNet.hocon})`)

  let network
  try {
    network = JSON.parse(nRes.text)
  } catch (e) {
    errors.push(`Invalid JSON in ${primaryNet.hocon}: ${e.message}`)
    return finish()
  }

  const agents = Array.isArray(network.tools) ? network.tools : []
  const agentNames = new Set(agents.map((a) => a.name).filter(Boolean))
  if (agentNames.has(primaryNet.front_man)) {
    passes.push(`front_man "${primaryNet.front_man}" verified inside .network.json`)
  } else {
    errors.push(`front_man "${primaryNet.front_man}" not found in .network.json tools[]`)
  }

  const linksPath = manifest.linking?.links_file || './links.json'
  const lRes = await readResource(linksPath, target)
  if (lRes.ok) {
    try {
      const links = JSON.parse(lRes.text)
      const netLinks = links.networks?.[primaryNet.name] || {}
      for (const [alias, targetUrl] of Object.entries(netLinks)) {
        const u = typeof targetUrl === 'string' ? targetUrl : targetUrl?.url || ''
        try {
          const origin = new URL(u).origin
          if (peerMode === 'closed' && !allowedPeers.has(origin)) {
            errors.push(`Peer "${alias}" (${origin}) in links.json is not listed in allowed_peers`)
          } else {
            passes.push(`Peer "${alias}" (${origin}) matches peer_policy`)
          }
        } catch {
          errors.push(`Invalid URL for peer "${alias}": ${u}`)
        }
      }
    } catch (e) {
      errors.push(`Invalid JSON in ${linksPath}: ${e.message}`)
    }
  } else {
    warnings.push(`Optional links file (${linksPath}) not found`)
  }

  finish()
}

function finish() {
  for (const p of passes) console.log(`  [PASS] ${p}`)
  for (const w of warnings) console.log(`  [WARN] ${w}`)
  for (const e of errors) console.log(`  [FAIL] ${e}`)

  console.log(`\nSummary: ${passes.length} passed, ${warnings.length} warnings, ${errors.length} errors.`)
  process.exit(errors.length > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('Fatal error:', err.message)
  process.exit(1)
})