/**
 * Open Agentic Web (MVP Profile 0.3) Conformance Validator & CORS Probe
 */

const SECRET_PATTERNS = [
  { label: 'Google/Gemini API Key', regex: /AIza[0-9A-Za-z\-_]{20,}/ },
  { label: 'OpenAI/Anthropic Secret Key', regex: /\bsk-[a-zA-Z0-9\-_]{20,}/ },
  { label: 'Bearer Token', regex: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/i },
  { label: 'GitHub Token', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}/ }
]

export function normalizeBaseUrl(rawInput) {
  let trimmed = (rawInput || '').trim()
  if (!trimmed) throw new Error('URL tidak boleh kosong.')
  if (!/^https?:\/\//i.test(trimmed)) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(trimmed)
    trimmed = (isLocal ? 'http://' : 'https://') + trimmed
  }
  const url = new URL(trimmed)
  const cleanPath = url.pathname.replace(/\/agent-manifest\.json$/i, '').replace(/\/+$/, '')
  return `${url.origin}${cleanPath}`
}

export function resolveRelativeUrl(baseUrl, relativePath) {
  if (!relativePath) return null
  try {
    return new URL(relativePath, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString()
  } catch {
    return null
  }
}

async function probeJsonEndpoint(url) {
  const startedAt = performance.now()
  try {
    const res = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store'
    })
    const latencyMs = Math.round(performance.now() - startedAt)
    const contentType = res.headers.get('content-type') || ''
    const acaoHeader = res.headers.get('access-control-allow-origin')
    const text = await res.text()

    return {
      url,
      ok: res.ok,
      status: res.status,
      latencyMs,
      contentType,
      acaoHeader,
      corsBlocked: false,
      text,
      error: res.ok ? null : `HTTP ${res.status} ${res.statusText}`
    }
  } catch (err) {
    const latencyMs = Math.round(performance.now() - startedAt)
    return {
      url,
      ok: false,
      status: 0,
      latencyMs,
      contentType: '',
      acaoHeader: null,
      corsBlocked: true,
      text: '',
      error: err?.message || 'Network / CORS blocked by browser'
    }
  }
}

export async function inspectRemoteSite(rawUrl) {
  const baseUrl = normalizeBaseUrl(rawUrl)
  const manifestUrl = `${baseUrl}/agent-manifest.json`
  const manifestProbe = await probeJsonEndpoint(manifestUrl)

  const report = {
    baseUrl,
    origin: new URL(baseUrl).origin,
    checkedAt: new Date().toISOString(),
    probes: {
      manifest: manifestProbe,
      network: null,
      links: null
    },
    files: {
      manifestRaw: manifestProbe.ok ? manifestProbe.text : '',
      networkRaw: '',
      linksRaw: ''
    }
  }

  if (!manifestProbe.ok) {
    return report
  }

  let parsedManifest = null
  try {
    parsedManifest = JSON.parse(manifestProbe.text)
  } catch {
    return report
  }

  const primaryNet = Array.isArray(parsedManifest.networks) ? parsedManifest.networks[0] : null
  const networkUrl = primaryNet?.hocon ? resolveRelativeUrl(baseUrl, primaryNet.hocon) : null
  const linksPath = parsedManifest?.linking?.links_file || './links.json'
  const linksUrl = resolveRelativeUrl(baseUrl, linksPath)

  const [netProbe, linksProbe] = await Promise.all([
    networkUrl ? probeJsonEndpoint(networkUrl) : Promise.resolve(null),
    linksUrl ? probeJsonEndpoint(linksUrl) : Promise.resolve(null)
  ])

  report.probes.network = netProbe
  report.probes.links = linksProbe
  if (netProbe?.ok) report.files.networkRaw = netProbe.text
  if (linksProbe?.ok) report.files.linksRaw = linksProbe.text

  return report
}

function safeParseJson(raw, label) {
  if (!raw || !raw.trim()) {
    return { ok: false, data: null, error: `${label} kosong.` }
  }
  try {
    const data = JSON.parse(raw)
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      return { ok: false, data: null, error: `${label} harus berupa objek JSON root.` }
    }
    return { ok: true, data, error: null }
  } catch (err) {
    return { ok: false, data: null, error: `Syntax error di ${label}: ${err.message}` }
  }
}

function isHttpUrl(value) {
  if (typeof value !== 'string') return false
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function detectCycles(adjacency) {
  const visited = new Set()
  const stack = new Set()
  const cycles = []

  function dfs(node, path) {
    visited.add(node)
    stack.add(node)
    const neighbors = adjacency.get(node) || []
    for (const next of neighbors) {
      if (!visited.has(next)) {
        dfs(next, [...path, next])
      } else if (stack.has(next)) {
        const idx = path.indexOf(next)
        cycles.push([...path.slice(idx), next])
      }
    }
    stack.delete(node)
  }

  for (const node of adjacency.keys()) {
    if (!visited.has(node)) {
      dfs(node, [node])
    }
  }
  return cycles
}

export function validateWorkspace({ manifestRaw, networkRaw, linksRaw, corsReport = null }) {
  const checks = []
  const addCheck = (severity, code, file, path, message, fixHint = '') => {
    checks.push({ id: `${code}-${checks.length}`, severity, code, file, path, message, fixHint })
  }

  const rawBundles = [
    { file: 'agent-manifest.json', text: manifestRaw || '' },
    { file: '.network.json', text: networkRaw || '' },
    { file: 'links.json', text: linksRaw || '' }
  ]
  let secretFound = false
  for (const bundle of rawBundles) {
    for (const pat of SECRET_PATTERNS) {
      if (pat.regex.test(bundle.text)) {
        secretFound = true
        addCheck(
          'error',
          'SECURITY_SECRET_LEAK',
          bundle.file,
          '$',
          `Terdeteksi pola kredensial sensitif (${pat.label}) di file konfigurasi publik!`,
          'Hapus API key atau token dari file JSON publik. Gunakan mode BYOK agar key hanya disimpan di memori browser pengguna.'
        )
      }
    }
  }
  if (!secretFound) {
    addCheck('pass', 'SECURITY_CLEAN', 'all', '$', 'Tidak ditemukan API key atau token rahasia yang bocor di file publik.')
  }

  if (corsReport) {
    const mProbe = corsReport.probes.manifest
    if (mProbe?.corsBlocked) {
      addCheck(
        'error',
        'CORS_BLOCKED',
        'agent-manifest.json',
        'HTTP Headers',
        `Browser memblokir fetch ke ${mProbe.url} (kemungkinan header Access-Control-Allow-Origin belum dipasang atau server tidak aktif).`,
        'Tambahkan header "Access-Control-Allow-Origin: *" pada file _headers (Cloudflare/Netlify) atau konfigurasi server.'
      )
    } else if (mProbe?.ok) {
      addCheck(
        'pass',
        'CORS_MANIFEST_OK',
        'agent-manifest.json',
        'HTTP Headers',
        `Manifest dapat diakses lintas origin (HTTP ${mProbe.status}, ${mProbe.latencyMs}ms).`
      )
    } else if (mProbe) {
      addCheck(
        'error',
        'MANIFEST_HTTP_ERROR',
        'agent-manifest.json',
        'HTTP Status',
        `Gagal mengambil manifest (${mProbe.error}).`,
        'Pastikan agent-manifest.json diletakkan di root folder public/.'
      )
    }

    if (corsReport.probes.network) {
      const nProbe = corsReport.probes.network
      if (nProbe.ok) {
        addCheck('pass', 'CORS_NETWORK_OK', '.network.json', 'HTTP Headers', `File .network.json berhasil diunduh (${nProbe.latencyMs}ms).`)
      } else {
        addCheck(
          'error',
          'NETWORK_FETCH_FAIL',
          '.network.json',
          'hocon',
          `Gagal mengambil file jaringan di ${nProbe.url}: ${nProbe.error}`,
          'Periksa path properti networks[0].hocon dan pastikan file tersedia dengan header CORS.'
        )
      }
    }
  }

  const mParse = safeParseJson(manifestRaw, 'agent-manifest.json')
  const nParse = safeParseJson(networkRaw, '.network.json')
  const lParse = linksRaw && linksRaw.trim()
    ? safeParseJson(linksRaw, 'links.json')
    : { ok: true, data: { version: 1, networks: {} }, error: null, empty: true }

  if (!mParse.ok) addCheck('error', 'JSON_SYNTAX_MANIFEST', 'agent-manifest.json', '$', mParse.error, 'Perbaiki tanda koma, kurung kurawal, atau tanda kutip.')
  if (!nParse.ok) addCheck('error', 'JSON_SYNTAX_NETWORK', '.network.json', '$', nParse.error, 'Perbaiki format JSON pada file definisi jaringan.')
  if (!lParse.ok) addCheck('error', 'JSON_SYNTAX_LINKS', 'links.json', '$', lParse.error, 'Perbaiki format JSON pada links.json.')

  const manifest = mParse.data
  const network = nParse.data
  const links = lParse.data

  const topology = {
    frontMan: null,
    agents: [],
    websiteActions: [],
    peerLinks: [],
    edges: []
  }

  let primaryNetwork = null
  const declaredWebsiteTools = new Set()
  const allowedPeers = new Set()
  const denyOrigins = new Set()
  let peerMode = 'closed'

  if (manifest) {
    if (manifest.spec_version === '0.3') {
      addCheck('pass', 'SPEC_VERSION_OK', 'agent-manifest.json', 'spec_version', 'Menggunakan Open Agentic Web MVP Profile spec_version "0.3".')
    } else {
      addCheck('warn', 'SPEC_VERSION_MISMATCH', 'agent-manifest.json', 'spec_version', `spec_version saat ini "${manifest.spec_version || 'kosong'}", disarankan "0.3".`, 'Set "spec_version": "0.3" pada root agent-manifest.json.')
    }

    if (manifest.brand?.name) {
      addCheck('pass', 'BRAND_OK', 'agent-manifest.json', 'brand.name', `Identitas situs terdaftar: "${manifest.brand.name}".`)
    } else {
      addCheck('warn', 'BRAND_MISSING', 'agent-manifest.json', 'brand', 'Properti brand.name belum diisi.', 'Tambahkan objek "brand": { "name": "...", "description": "..." }.')
    }

    if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
      addCheck('error', 'NETWORKS_EMPTY', 'agent-manifest.json', 'networks', 'Array "networks" wajib ada dan berisi minimal 1 definisi jaringan.', 'Tambahkan minimal satu objek berisi name, front_man, dan hocon.')
    } else {
      primaryNetwork = manifest.networks[0]
      if (!primaryNetwork.name) {
        addCheck('error', 'NET_NAME_MISSING', 'agent-manifest.json', 'networks[0].name', 'Properti networks[0].name kosong.')
      }
      if (!primaryNetwork.front_man) {
        addCheck('error', 'FRONT_MAN_MISSING', 'agent-manifest.json', 'networks[0].front_man', 'Properti "front_man" wajib diisi (perhatikan penamaan MVP 0.3 memakai front_man, bukan front_agent).', 'Tambahkan "front_man": "<nama_agen_utama>".')
      } else {
        topology.frontMan = primaryNetwork.front_man
      }
      if (!primaryNetwork.hocon) {
        addCheck('error', 'HOCON_MISSING', 'agent-manifest.json', 'networks[0].hocon', 'Properti "hocon" yang menunjuk ke file .network.json belum diisi.', 'Tambahkan "hocon": "./nama.network.json".')
      }
    }

    if (manifest.llm_router?.mode === 'byok') {
      addCheck('pass', 'LLM_ROUTER_BYOK', 'agent-manifest.json', 'llm_router.mode', 'Runtime dikonfigurasi dengan mode BYOK (Bring Your Own Key).')
    } else {
      addCheck('warn', 'LLM_ROUTER_WARN', 'agent-manifest.json', 'llm_router', 'Disarankan mendeklarasikan llm_router.mode = "byok" agar runtime berjalan langsung di browser juri.', 'Tambahkan "llm_router": { "mode": "byok", "default_provider": "gemini" }.')
    }

    const agentTools = manifest.actions?.agentTools
    if (Array.isArray(agentTools)) {
      for (const act of agentTools) {
        declaredWebsiteTools.add(act)
        declaredWebsiteTools.add(act.startsWith('website_') ? act : `website_${act}`)
        topology.websiteActions.push(act.startsWith('website_') ? act : `website_${act}`)
      }
    }

    peerMode = manifest.peer_policy?.mode
    if (peerMode === 'closed' || peerMode === 'open') {
      addCheck('pass', 'PEER_POLICY_OK', 'agent-manifest.json', 'peer_policy.mode', `Kebijakan peer valid dengan mode "${peerMode}".`)
    } else {
      peerMode = 'closed'
      addCheck('error', 'PEER_POLICY_INVALID', 'agent-manifest.json', 'peer_policy.mode', `peer_policy.mode tidak valid ("${manifest.peer_policy?.mode || 'kosong'}"). Harus "closed" atau "open".`, 'Tambahkan "peer_policy": { "mode": "closed", "deny_origins": [] }.')
    }

    if (Array.isArray(manifest.allowed_peers)) {
      for (const p of manifest.allowed_peers) {
        try {
          const origin = new URL(p).origin
          allowedPeers.add(origin)
        } catch {
          addCheck('error', 'ALLOWED_PEER_INVALID_URL', 'agent-manifest.json', 'allowed_peers', `Entri allowed_peers bukan URL origin valid: "${p}".`, 'Gunakan format origin penuh seperti "https://peer-domain.com".')
        }
      }
    } else {
      addCheck('warn', 'ALLOWED_PEERS_MISSING', 'agent-manifest.json', 'allowed_peers', 'Array allowed_peers tidak ditemukan (dianggap kosong).', 'Tambahkan "allowed_peers": [] untuk kejelasan kebijakan.')
    }

    if (Array.isArray(manifest.peer_policy?.deny_origins)) {
      for (const d of manifest.peer_policy.deny_origins) {
        try {
          denyOrigins.add(new URL(d).origin)
        } catch {
          addCheck('warn', 'DENY_ORIGIN_INVALID', 'agent-manifest.json', 'peer_policy.deny_origins', `Entri deny_origins bukan URL valid: "${d}".`)
        }
      }
    }
  }

  const symbolicLinks = new Map()
  if (links) {
    if (links.version !== 1 && !lParse.empty) {
      addCheck('warn', 'LINKS_VERSION', 'links.json', 'version', `Versi links.json adalah "${links.version}", standar MVP 0.3 memakai version: 1.`, 'Set "version": 1 pada links.json.')
    }
    const netMap = links.networks || {}
    const activeLinksObj = primaryNetwork?.name ? (netMap[primaryNetwork.name] || {}) : {}
    for (const [alias, target] of Object.entries(activeLinksObj)) {
      const targetUrl = typeof target === 'string' ? target : target?.url || target?.origin || ''
      symbolicLinks.set(alias, targetUrl)
      topology.peerLinks.push({ alias, targetUrl })

      if (!isHttpUrl(targetUrl)) {
        addCheck('error', 'PEER_LINK_INVALID_URL', 'links.json', `networks.${primaryNetwork?.name}.${alias}`, `Target peer "${alias}" bukan URL HTTP/HTTPS yang valid ("${targetUrl}").`, 'Isi dengan URL peer lengkap, misal "https://peer.example.com/agent-manifest.json".')
      } else {
        const peerOrigin = new URL(targetUrl).origin
        if (denyOrigins.has(peerOrigin)) {
          addCheck('error', 'PEER_DENIED_CONFLICT', 'links.json', `networks.${primaryNetwork?.name}.${alias}`, `Peer "${alias}" (${peerOrigin}) tercantum di links.json tetapi diblokir oleh peer_policy.deny_origins.`, 'Hapus dari links.json atau keluarkan origin dari deny_origins.')
        } else if (peerMode === 'closed' && !allowedPeers.has(peerOrigin)) {
          addCheck(
            'error',
            'PEER_NOT_WHITELISTED',
            'agent-manifest.json',
            'allowed_peers',
            `Peer "${alias}" (${peerOrigin}) tidak terdaftar di allowed_peers padahal peer_policy.mode adalah "closed".`,
            `Tambahkan "${peerOrigin}" ke dalam array allowed_peers di agent-manifest.json.`
          )
        } else {
          addCheck('pass', 'PEER_LINK_ALLOWED', 'links.json', `networks.${primaryNetwork?.name}.${alias}`, `Peer lintas situs "${alias}" (${peerOrigin}) sesuai kebijakan allowed_peers.`)
        }
      }
    }
  }

  if (network) {
    const toolsList = Array.isArray(network.tools) ? network.tools : null
    if (!toolsList || toolsList.length === 0) {
      addCheck('error', 'NETWORK_TOOLS_EMPTY', '.network.json', 'tools', 'Array "tools" di .network.json kosong atau tidak ditemukan.', 'Definisikan minimal 1 agen (front_man) di dalam array tools[].')
    } else {
      const agentNames = new Set()
      const adjacency = new Map()

      for (let i = 0; i < toolsList.length; i++) {
        const agent = toolsList[i]
        if (!agent?.name) {
          addCheck('error', 'AGENT_NAME_MISSING', '.network.json', `tools[${i}]`, 'Terdapat node agen tanpa properti "name".')
          continue
        }
        if (agentNames.has(agent.name)) {
          addCheck('error', 'AGENT_DUPLICATE_NAME', '.network.json', `tools[${i}].name`, `Nama agen duplikat ditemukan: "${agent.name}".`, 'Pastikan setiap agen memiliki nama unik.')
        }
        agentNames.add(agent.name)
        adjacency.set(agent.name, [])
        topology.agents.push({
          name: agent.name,
          isFrontMan: agent.name === primaryNetwork?.front_man,
          description: agent.function?.description || '',
          toolCount: Array.isArray(agent.tools) ? agent.tools.length : 0
        })

        if (!agent.function?.description) {
          addCheck('warn', 'AGENT_DESC_MISSING', '.network.json', `tools.${agent.name}.function.description`, `Agen "${agent.name}" belum memiliki deskripsi fungsi.`, 'Tambahkan function.description agar front_man tahu kapan mendelegasikan tugas.')
        }
        if (!agent.instructions || agent.instructions.trim().length < 15) {
          addCheck('warn', 'AGENT_INSTR_SHORT', '.network.json', `tools.${agent.name}.instructions`, `Instruksi agen "${agent.name}" kosong atau terlalu singkat.`, 'Tulis instruksi peran dan batasan grounding yang jelas.')
        }
      }

      if (primaryNetwork?.front_man) {
        if (agentNames.has(primaryNetwork.front_man)) {
          addCheck('pass', 'FRONT_MAN_REACHABLE', '.network.json', 'tools', `front_man "${primaryNetwork.front_man}" ditemukan dan terhubung di .network.json.`)
        } else {
          addCheck(
            'error',
            'FRONT_MAN_NOT_FOUND',
            '.network.json',
            'tools',
            `front_man "${primaryNetwork.front_man}" (dari agent-manifest.json) tidak ditemukan di .network.json! Agen tersedia: [${[...agentNames].join(', ')}].`,
            `Samakan networks[0].front_man dengan salah satu nama agen di .network.json.`
          )
        }
      }

      for (const agent of toolsList) {
        if (!agent?.name || !Array.isArray(agent.tools)) continue
        for (const ref of agent.tools) {
          if (agentNames.has(ref)) {
            adjacency.get(agent.name).push(ref)
            topology.edges.push({ source: agent.name, target: ref, kind: 'internal' })
          } else if (ref.startsWith('website_')) {
            if (declaredWebsiteTools.has(ref)) {
              topology.edges.push({ source: agent.name, target: ref, kind: 'website' })
            } else {
              const rawAction = ref.replace(/^website_/, '')
              addCheck(
                'error',
                'UNDECLARED_WEBSITE_ACTION',
                'agent-manifest.json',
                'actions.agentTools',
                `Agen "${agent.name}" memanggil "${ref}", tetapi "${rawAction}" belum dideklarasikan di manifest.actions.agentTools.`,
                `Tambahkan "${rawAction}" ke dalam actions.agentTools di agent-manifest.json.`
              )
            }
          } else if (symbolicLinks.has(ref) || (ref.startsWith('link:') && symbolicLinks.has(ref.slice(5)))) {
            const alias = ref.startsWith('link:') ? ref.slice(5) : ref
            topology.edges.push({ source: agent.name, target: alias, kind: 'peer', url: symbolicLinks.get(alias) })
          } else if (isHttpUrl(ref)) {
            const origin = new URL(ref).origin
            topology.edges.push({ source: agent.name, target: ref, kind: 'remote', url: ref })
            if (denyOrigins.has(origin)) {
              addCheck('error', 'REMOTE_TOOL_DENIED', '.network.json', `tools.${agent.name}.tools`, `Remote tool "${ref}" diblokir oleh deny_origins.`)
            } else if (peerMode === 'closed' && !allowedPeers.has(origin)) {
              addCheck(
                'error',
                'REMOTE_TOOL_UNWHITELISTED',
                'agent-manifest.json',
                'allowed_peers',
                `Agen "${agent.name}" merujuk URL eksternal "${ref}", tetapi origin "${origin}" belum masuk allowed_peers.`,
                `Tambahkan "${origin}" ke allowed_peers.`
              )
            }
          } else {
            addCheck(
              'error',
              'DANGLING_TOOL_REF',
              '.network.json',
              `tools.${agent.name}.tools`,
              `Referensi tool "${ref}" pada agen "${agent.name}" tidak dikenal (bukan sub-agen, bukan website action terdaftar, bukan alias links.json).`,
              `Definisikan agen "${ref}", daftarkan di links.json, atau hapus referensi yang salah ketik.`
            )
          }
        }
      }

      const cycles = detectCycles(adjacency)
      if (cycles.length > 0) {
        for (const cycle of cycles) {
          addCheck(
            'error',
            'CIRCULAR_DELEGATION',
            '.network.json',
            'tools',
            `Terdeteksi siklus delegasi tak berujung (circular loop): ${cycle.join(' → ')}.`,
            'Putus salah satu referensi balik di array tools[] agar runtime tidak infinite loop.'
          )
        }
      } else {
        addCheck('pass', 'NO_CYCLES', '.network.json', 'tools', 'Graf delegasi antar-agen bebas dari circular loop.')
      }
    }
  }

  const errors = checks.filter((c) => c.severity === 'error')
  const warnings = checks.filter((c) => c.severity === 'warn')
  const passed = checks.filter((c) => c.severity === 'pass')

  const score = Math.max(0, Math.min(100, 100 - errors.length * 18 - warnings.length * 6))

  return {
    score,
    status: errors.length === 0 ? (warnings.length === 0 ? 'compliant' : 'warnings') : 'non-compliant',
    counts: {
      errors: errors.length,
      warnings: warnings.length,
      passed: passed.length
    },
    checks,
    topology,
    parsed: { manifest, network, links }
  }
}