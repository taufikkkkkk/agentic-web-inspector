/**
 * Automated Policy & Security Stress Test Suite for Open Agentic Web (MVP 0.3)
 */

const SECRET_REGEX = /AIza[0-9A-Za-z\-_]{20,}|\bsk-[a-zA-Z0-9\-_]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}/

export function runPolicyStressTests({ manifestRaw, networkRaw, linksRaw, validation }) {
  const results = []
  const manifest = validation?.parsed?.manifest
  const network = validation?.parsed?.network
  const links = validation?.parsed?.links

  // Test 1: Zero Secret Leakage in Public Files
  const allRaw = `${manifestRaw || ''}\n${networkRaw || ''}\n${linksRaw || ''}`
  const hasSecret = SECRET_REGEX.test(allRaw)
  results.push({
    id: 'SEC_NO_SECRETS',
    name: 'Public Credential Hygiene (BYOK Enforcement)',
    status: hasSecret ? 'fail' : 'pass',
    expected: 'Tidak ada API key/token tertanam di file JSON publik.',
    detail: hasSecret
      ? 'GAGAL: Terdeteksi pola API key rahasia di konfigurasi publik!'
      : 'LULUS: Tidak ada kredensial sensitif ditemukan; aman untuk mode BYOK.'
  })

  // Test 2: Untrusted Peer Origin Block Simulation
  const peerMode = manifest?.peer_policy?.mode
  const allowedPeers = new Set(
    (manifest?.allowed_peers || [])
      .map((u) => { try { return new URL(u).origin } catch { return null } })
      .filter(Boolean)
  )
  const evilOrigin = 'https://evil-untrusted-peer.invalid'
  const blocksEvil = peerMode === 'closed' && !allowedPeers.has(evilOrigin)
  results.push({
    id: 'SEC_UNTRUSTED_PEER_BLOCK',
    name: 'Untrusted Origin Probe (https://evil-untrusted-peer.invalid)',
    status: blocksEvil ? 'pass' : peerMode === 'open' ? 'warn' : 'fail',
    expected: 'Origin eksternal tak dikenal wajib ditolak saat peer_policy.mode = "closed".',
    detail: blocksEvil
      ? 'LULUS: Runtime memblokir panggilan ke origin tak terdaftar (fail-closed).'
      : peerMode === 'open'
        ? 'PERINGATAN: peer_policy.mode = "open" mengizinkan semua origin (tetap butuh consent visitor).'
        : 'GAGAL: peer_policy.mode belum dikonfigurasi dengan benar.'
  })

  // Test 3: Whitelist Consistency for All links.json Entries
  const unwhitelistedErrors = (validation?.checks || []).filter(
    (c) => c.code === 'PEER_NOT_WHITELISTED' || c.code === 'REMOTE_TOOL_UNWHITELISTED' || c.code === 'PEER_DENIED_CONFLICT'
  )
  results.push({
    id: 'SEC_PEER_CONSISTENCY',
    name: 'Cross-Site links.json vs allowed_peers & deny_origins',
    status: unwhitelistedErrors.length === 0 ? 'pass' : 'fail',
    expected: 'Semua peer aktif di links.json selaras dengan allowed_peers dan tidak bentrok dengan deny_origins.',
    detail:
      unwhitelistedErrors.length === 0
        ? 'LULUS: Tidak ada konflik kebijakan peer lintas situs.'
        : `GAGAL: Ditemukan ${unwhitelistedErrors.length} pelanggaran kebijakan peer (${unwhitelistedErrors[0].code}).`
  })

  // Test 4: Undeclared Website Action Sandbox Probe
  const undeclaredWebErrors = (validation?.checks || []).filter((c) => c.code === 'UNDECLARED_WEBSITE_ACTION')
  results.push({
    id: 'SEC_WEBSITE_ACTION_GUARD',
    name: 'Website Action Capability Allow-List',
    status: undeclaredWebErrors.length === 0 ? 'pass' : 'fail',
    expected: 'Setiap pemanggilan website_* wajib terdaftar eksplisit di manifest.actions.agentTools.',
    detail:
      undeclaredWebErrors.length === 0
        ? 'LULUS: Semua aksi DOM/browser yang dipanggil agen telah dideklarasikan.'
        : `GAGAL: ${undeclaredWebErrors[0].message}`
  })

  // Test 5: Circular Delegation / Infinite Loop Resilience
  const cycleErrors = (validation?.checks || []).filter((c) => c.code === 'CIRCULAR_DELEGATION')
  const hasFrontMan = Boolean(
    manifest?.networks?.[0]?.front_man &&
    Array.isArray(network?.tools) &&
    network.tools.some((t) => t.name === manifest.networks[0].front_man)
  )
  results.push({
    id: 'SEC_GRAPH_SAFETY',
    name: 'Front Man Entry & Infinite Loop Prevention',
    status: cycleErrors.length === 0 && hasFrontMan ? 'pass' : 'fail',
    expected: 'front_man valid dan graf delegasi bebas circular loop.',
    detail:
      cycleErrors.length > 0
        ? `GAGAL: ${cycleErrors[0].message}`
        : !hasFrontMan
          ? 'GAGAL: front_man tidak dapat dijangkau di .network.json.'
          : 'LULUS: Entry point front_man terverifikasi dan graf asiklik (bebas loop).'
  })

  const passedCount = results.filter((r) => r.status === 'pass').length
  return {
    ranAt: new Date().toLocaleTimeString('id-ID', { hour12: false }),
    passedCount,
    totalCount: results.length,
    allPassed: passedCount === results.length,
    results
  }
}