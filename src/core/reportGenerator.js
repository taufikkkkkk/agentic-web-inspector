/**
 * Audit Report (Markdown) & Conformance SVG/README Badge Generator
 */

export function buildConformanceBadgeSvg({ score, status }) {
  const color = status === 'compliant' ? '#22c55e' : status === 'warnings' ? '#f59e0b' : '#ef4444'
  const label = 'Open Agentic Web 0.3'
  const rightText = `${score}/100 ${status === 'compliant' ? 'PASS' : status === 'warnings' ? 'WARN' : 'FAIL'}`

  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="24" role="img" aria-label="${label}: ${rightText}">
  <rect width="152" height="24" rx="4" fill="#131820"/>
  <rect x="148" width="108" height="24" rx="4" fill="${color}"/>
  <rect x="148" width="6" height="24" fill="${color}"/>
  <g font-family="DejaVu Sans,Verdana,Geneva,sans-serif" font-size="11" font-weight="700">
    <text x="76" y="16" fill="#e6edf3" text-anchor="middle">${label}</text>
    <text x="202" y="16" fill="#08121c" text-anchor="middle">${rightText}</text>
  </g>
</svg>`
}

export function buildBadgeMarkdown({ score, status, inspectorOrigin }) {
  const color = status === 'compliant' ? '22c55e' : status === 'warnings' ? 'f59e0b' : 'ef4444'
  const state = status === 'compliant' ? 'PASS' : status === 'warnings' ? 'WARN' : 'FAIL'
  const msg = encodeURIComponent(`${score}/100 ${state}`)
  const badgeUrl = `https://img.shields.io/badge/Open_Agentic_Web_0.3-${msg}-${color}?style=for-the-badge`
  const link = inspectorOrigin || 'https://github.com/taufikkkkkk/agentic-web-inspector'
  return `[![Open Agentic Web MVP 0.3](${badgeUrl})](${link})`
}

export function buildAuditMarkdown({ validation, corsReport, inspectorOrigin }) {
  const fence = '\x60\x60\x60'
  const brand = validation?.parsed?.manifest?.brand?.name || 'Unnamed Agent Site'
  const frontMan = validation?.topology?.frontMan || '(missing)'
  const badgeMd = buildBadgeMarkdown({
    score: validation.score,
    status: validation.status,
    inspectorOrigin
  })

  const lines = [
    `# Open Agentic Web Conformance Audit Report`,
    '',
    badgeMd,
    '',
    `- **Site / Workspace:** ${brand}`,
    `- **Spec Profile:** Open Agentic Web MVP Profile 0.3`,
    `- **Score:** **${validation.score}/100** (${validation.counts.errors} Errors, ${validation.counts.warnings} Warnings, ${validation.counts.passed} Passed)`,
    `- **Active Front Man:** \x60${frontMan}\x60`,
    `- **Topology:** ${validation.topology.agents.length} Agents, ${validation.topology.edges.length} Connections, ${validation.topology.websiteActions.length} Website Actions, ${validation.topology.peerLinks.length} Peer Links`,
    `- **Generated At:** ${new Date().toISOString()}`,
    ''
  ]

  if (corsReport) {
    lines.push(
      `## Live CORS Probe`,
      `- **Origin:** ${corsReport.origin}`,
      `- **Manifest Status:** ${corsReport.probes.manifest?.ok ? `HTTP ${corsReport.probes.manifest.status} (${corsReport.probes.manifest.latencyMs}ms)` : corsReport.probes.manifest?.error}`,
      ''
    )
  }

  lines.push(`## Detailed Conformance Checks`, '')
  for (const c of validation.checks) {
    const icon = c.severity === 'pass' ? '[PASS]' : c.severity === 'warn' ? '[WARN]' : '[FAIL]'
    lines.push(`- **${icon} \x60${c.code}\x60** (\x60${c.file} -> ${c.path}\x60): ${c.message}`)
    if (c.fixHint) lines.push(`  - *Fix Hint:* ${c.fixHint}`)
  }

  lines.push(
    '',
    `## Verify Locally via CLI`,
    `${fence}bash`,
    `node community-helper/check-agent-web.mjs ./public`,
    `${fence}`,
    ''
  )

  return lines.join('\n')
}