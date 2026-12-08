/**
 * Cross-Site Federation Crawler for Open Agentic Web (MVP Profile 0.3)
 * Crawls links.json & remote tool origins via live browser CORS fetches.
 */
import { inspectRemoteSite } from './validator.js'

export async function crawlFederation({ manifest, network, links, selfOrigin }) {
  const origin = selfOrigin || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173')
  const sites = []
  const edges = []

  const primaryNet = manifest?.networks?.[0]
  const peerMode = manifest?.peer_policy?.mode || 'closed'
  const allowedPeers = new Set(
    (manifest?.allowed_peers || [])
      .map((u) => { try { return new URL(u).origin } catch { return null } })
      .filter(Boolean)
  )
  const denyOrigins = new Set(
    (manifest?.peer_policy?.deny_origins || [])
      .map((u) => { try { return new URL(u).origin } catch { return null } })
      .filter(Boolean)
  )

  const rootSite = {
    id: 'root_site',
    origin,
    brand: manifest?.brand?.name || 'Current Workspace',
    frontMan: primaryNet?.front_man || '(missing)',
    agentCount: Array.isArray(network?.tools) ? network.tools.length : 0,
    status: 'self',
    corsReady: true,
    latencyMs: 0,
    depth: 0,
    error: null
  }
  sites.push(rootSite)

  // Collect declared peers from links.json
  const targets = []
  const netLinks = primaryNet?.name ? (links?.networks?.[primaryNet.name] || {}) : {}
  for (const [alias, rawTarget] of Object.entries(netLinks)) {
    const url = typeof rawTarget === 'string' ? rawTarget : rawTarget?.url || ''
    if (url) targets.push({ alias, url })
  }

  // Probe all peer sites concurrently
  const probeResults = await Promise.all(
    targets.map(async ({ alias, url }, idx) => {
      let peerOrigin = 'invalid-url'
      try {
        peerOrigin = new URL(url).origin
      } catch {
        // invalid URL
      }

      let policyStatus = 'allowed'
      if (denyOrigins.has(peerOrigin)) policyStatus = 'denied'
      else if (peerMode === 'closed' && !allowedPeers.has(peerOrigin)) policyStatus = 'unwhitelisted'

      const siteId = `peer_${idx}_${alias}`
      edges.push({
        id: `fed_edge_${idx}`,
        source: rootSite.id,
        target: siteId,
        alias,
        policyStatus
      })

      if (peerOrigin === 'invalid-url') {
        return {
          id: siteId,
          alias,
          origin: url,
          brand: alias,
          frontMan: '-',
          agentCount: 0,
          status: 'unreachable',
          corsReady: false,
          latencyMs: 0,
          depth: 1,
          policyStatus,
          error: 'URL manifest peer tidak valid'
        }
      }

      try {
        const report = await inspectRemoteSite(url)
        const mProbe = report.probes.manifest
        let remoteBrand = alias
        let remoteFrontMan = '-'
        let remoteAgents = 0

        if (report.files.manifestRaw) {
          try {
            const pm = JSON.parse(report.files.manifestRaw)
            remoteBrand = pm.brand?.name || alias
            remoteFrontMan = pm.networks?.[0]?.front_man || '-'
          } catch {
            // ignore parse err
          }
        }
        if (report.files.networkRaw) {
          try {
            const pn = JSON.parse(report.files.networkRaw)
            remoteAgents = Array.isArray(pn.tools) ? pn.tools.length : 0
          } catch {
            // ignore parse err
          }
        }

        return {
          id: siteId,
          alias,
          origin: peerOrigin,
          url,
          brand: remoteBrand,
          frontMan: remoteFrontMan,
          agentCount: remoteAgents,
          status: mProbe?.ok ? 'online' : mProbe?.corsBlocked ? 'cors_blocked' : 'unreachable',
          httpStatus: mProbe?.status || 0,
          corsReady: Boolean(mProbe?.ok),
          latencyMs: mProbe?.latencyMs || 0,
          depth: 1,
          policyStatus,
          error: mProbe?.ok ? null : (mProbe?.error || 'Tidak dapat dijangkau via CORS')
        }
      } catch (err) {
        return {
          id: siteId,
          alias,
          origin: peerOrigin,
          url,
          brand: alias,
          frontMan: '-',
          agentCount: 0,
          status: 'unreachable',
          httpStatus: 0,
          corsReady: false,
          latencyMs: 0,
          depth: 1,
          policyStatus,
          error: err.message
        }
      }
    })
  )

  sites.push(...probeResults)

  return {
    crawledAt: new Date().toLocaleTimeString('id-ID', { hour12: false }),
    sites,
    edges,
    summary: {
      totalSites: sites.length,
      onlinePeers: probeResults.filter((s) => s.status === 'online').length,
      blockedOrOffline: probeResults.filter((s) => s.status !== 'online').length,
      policyViolations: probeResults.filter((s) => s.policyStatus !== 'allowed').length
    }
  }
}