<script setup>
import { ref, computed, watch } from 'vue'
import { crawlFederation } from '../core/federation.js'

const props = defineProps({
  validation: { type: Object, required: true },
  manifestRaw: { type: String, required: true },
  networkRaw: { type: String, required: true },
  linksRaw: { type: String, required: true }
})

const emit = defineEmits(['update-files', 'auto-fix'])

// Sub-mode: 'local' (agent graph) | 'federation' (cross-site crawler)
const viewMode = ref('local')

// Federation Crawler State
const isCrawling = ref(false)
const federationData = ref(null)

async function runFederationCrawl() {
  isCrawling.value = true
  try {
    federationData.value = await crawlFederation({
      manifest: props.validation.parsed?.manifest,
      network: props.validation.parsed?.network,
      links: props.validation.parsed?.links,
      selfOrigin: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    })
  } finally {
    isCrawling.value = false
  }
}

watch(viewMode, (mode) => {
  if (mode === 'federation') {
    runFederationCrawl()
  }
})

// Local Graph State
const positions = ref({})
const selectedNodeId = ref(null)
const dragging = ref(null)
const svgRef = ref(null)

const showModal = ref(null)
const newItemName = ref('')
const newItemDesc = ref('')
const newItemUrl = ref('https://peer-agent.example.com/agent-manifest.json')
const newItemParent = ref('')

const parsedData = computed(() => props.validation.parsed || {})

const graphNodes = computed(() => {
  const nodes = []
  const topo = props.validation.topology
  const frontMan = topo.frontMan

  const agents = topo.agents || []
  const frontAgents = agents.filter((a) => a.name === frontMan)
  const subAgents = agents.filter((a) => a.name !== frontMan)

  frontAgents.forEach((a, i) => {
    nodes.push({
      id: a.name,
      label: a.name,
      kind: 'front_man',
      subtitle: 'FRONT MAN (Entry)',
      desc: a.description,
      defaultX: 50,
      defaultY: 160 + i * 130
    })
  })

  subAgents.forEach((a, i) => {
    nodes.push({
      id: a.name,
      label: a.name,
      kind: 'agent',
      subtitle: 'SUB-AGENT',
      desc: a.description,
      defaultX: 340,
      defaultY: 60 + i * 130
    })
  })

  const leafStartY = 55
  let leafIdx = 0

  const seenWeb = new Set()
  for (const act of topo.websiteActions) {
    if (seenWeb.has(act)) continue
    seenWeb.add(act)
    nodes.push({
      id: act,
      label: act,
      kind: 'website',
      subtitle: 'WEBSITE ACTION',
      desc: 'Local DOM / Client tool',
      defaultX: 640,
      defaultY: leafStartY + leafIdx++ * 110
    })
  }

  const seenPeer = new Set()
  for (const peer of topo.peerLinks) {
    if (seenPeer.has(peer.alias)) continue
    seenPeer.add(peer.alias)
    let originLabel = peer.targetUrl
    try {
      originLabel = new URL(peer.targetUrl).host
    } catch {
      // keep raw
    }
    nodes.push({
      id: peer.alias,
      label: peer.alias,
      kind: 'peer',
      subtitle: `PEER • ${originLabel}`,
      desc: peer.targetUrl,
      defaultX: 640,
      defaultY: leafStartY + leafIdx++ * 110
    })
  }

  return nodes
})

watch(
  graphNodes,
  (nodes) => {
    const next = { ...positions.value }
    for (const n of nodes) {
      if (!next[n.id]) next[n.id] = { x: n.defaultX, y: n.defaultY }
    }
    positions.value = next
  },
  { immediate: true }
)

function resetLayout() {
  const next = {}
  for (const n of graphNodes.value) {
    next[n.id] = { x: n.defaultX, y: n.defaultY }
  }
  positions.value = next
}

const NODE_W = 215
const NODE_H = 74

const cycleEdges = computed(() => {
  const set = new Set()
  for (const c of props.validation.checks) {
    if (c.code === 'CIRCULAR_DELEGATION') {
      const m = c.message.match(/:\s(.+)\.$/)
      if (m) {
        const parts = m[1].split(' → ')
        for (let i = 0; i < parts.length - 1; i++) {
          set.add(`${parts[i]}->${parts[i + 1]}`)
        }
      }
    }
  }
  return set
})

const renderedEdges = computed(() => {
  const nodeMap = new Map(graphNodes.value.map((n) => [n.id, n]))
  return props.validation.topology.edges
    .filter((e) => nodeMap.has(e.source) && nodeMap.has(e.target))
    .map((e, idx) => {
      const p1 = positions.value[e.source] || { x: 0, y: 0 }
      const p2 = positions.value[e.target] || { x: 0, y: 0 }
      const isCycle = cycleEdges.value.has(`${e.source}->${e.target}`)
      const x1 = p1.x + NODE_W
      const y1 = p1.y + NODE_H / 2
      const x2 = p2.x
      const y2 = p2.y + NODE_H / 2

      let path = ''
      if (x2 >= x1 - 20) {
        const dx = Math.max(55, (x2 - x1) * 0.5)
        path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
      } else {
        const loopOffset = p2.y >= p1.y ? 60 : -60
        const sx = p1.x + NODE_W / 2
        const sy = p2.y >= p1.y ? p1.y + NODE_H : p1.y
        const tx = p2.x + NODE_W / 2
        const ty = p2.y >= p1.y ? p2.y : p2.y + NODE_H
        path = `M ${sx} ${sy} C ${sx + 90} ${sy + loopOffset}, ${tx + 90} ${ty - loopOffset}, ${tx} ${ty}`
      }

      return {
        id: `${e.source}-${e.target}-${idx}`,
        source: e.source,
        target: e.target,
        kind: isCycle ? 'cycle' : e.kind,
        path
      }
    })
})

function startDrag(evt, nodeId) {
  selectedNodeId.value = nodeId
  const pt = getSvgPoint(evt)
  const pos = positions.value[nodeId] || { x: 0, y: 0 }
  dragging.value = { id: nodeId, offsetX: pt.x - pos.x, offsetY: pt.y - pos.y }
}

function onPointerMove(evt) {
  if (!dragging.value) return
  const pt = getSvgPoint(evt)
  positions.value = {
    ...positions.value,
    [dragging.value.id]: {
      x: Math.max(12, Math.round(pt.x - dragging.value.offsetX)),
      y: Math.max(12, Math.round(pt.y - dragging.value.offsetY))
    }
  }
}

function endDrag() {
  dragging.value = null
}

function getSvgPoint(evt) {
  const svg = svgRef.value
  if (!svg) return { x: evt.clientX, y: evt.clientY }
  const rect = svg.getBoundingClientRect()
  return { x: evt.clientX - rect.left, y: evt.clientY - rect.top }
}

const selectedAgentObj = computed(() => {
  if (!selectedNodeId.value || !parsedData.value.network?.tools) return null
  return parsedData.value.network.tools.find((t) => t.name === selectedNodeId.value) || null
})

const availableTargetsForSelected = computed(() => {
  if (!selectedAgentObj.value) return []
  const selfName = selectedAgentObj.value.name
  const items = []
  for (const a of props.validation.topology.agents) {
    if (a.name !== selfName) items.push({ id: a.name, label: a.name, kind: 'internal' })
  }
  for (const w of props.validation.topology.websiteActions) {
    items.push({ id: w, label: w, kind: 'website' })
  }
  for (const p of props.validation.topology.peerLinks) {
    items.push({ id: p.alias, label: p.alias, kind: 'peer' })
  }
  return items
})

function cloneParsed() {
  return {
    manifest: JSON.parse(props.manifestRaw),
    network: JSON.parse(props.networkRaw),
    links: props.linksRaw.trim() ? JSON.parse(props.linksRaw) : { version: 1, networks: {} }
  }
}

function commitClone(bundle) {
  emit('update-files', {
    manifestRaw: JSON.stringify(bundle.manifest, null, 2),
    networkRaw: JSON.stringify(bundle.network, null, 2),
    linksRaw: JSON.stringify(bundle.links, null, 2)
  })
}

function toggleToolEdge(targetId) {
  try {
    const bundle = cloneParsed()
    const agent = bundle.network.tools.find((t) => t.name === selectedNodeId.value)
    if (!agent) return
    if (!Array.isArray(agent.tools)) agent.tools = []
    if (agent.tools.includes(targetId)) agent.tools = agent.tools.filter((t) => t !== targetId)
    else agent.tools.push(targetId)
    commitClone(bundle)
  } catch {
    // ignore
  }
}

function setAsFrontMan(agentName) {
  try {
    const bundle = cloneParsed()
    if (!Array.isArray(bundle.manifest.networks) || bundle.manifest.networks.length === 0) {
      bundle.manifest.networks = [{ name: 'default_net', front_man: agentName, hocon: './default_net.network.json' }]
    } else {
      bundle.manifest.networks[0].front_man = agentName
    }
    commitClone(bundle)
  } catch {
    // ignore
  }
}

function updateSelectedAgentField(field, value) {
  try {
    const bundle = cloneParsed()
    const agent = bundle.network.tools.find((t) => t.name === selectedNodeId.value)
    if (!agent) return
    if (field === 'description') {
      if (!agent.function) agent.function = {}
      agent.function.description = value
    } else if (field === 'instructions') {
      agent.instructions = value
    }
    commitClone(bundle)
  } catch {
    // ignore
  }
}

function deleteSelectedAgent() {
  try {
    const bundle = cloneParsed()
    const name = selectedNodeId.value
    bundle.network.tools = bundle.network.tools.filter((t) => t.name !== name)
    for (const a of bundle.network.tools) {
      if (Array.isArray(a.tools)) a.tools = a.tools.filter((ref) => ref !== name)
    }
    selectedNodeId.value = null
    commitClone(bundle)
  } catch {
    // ignore
  }
}

function openAddModal(type) {
  showModal.value = type
  newItemName.value = type === 'agent' ? 'policy_checker' : type === 'action' ? 'export_report' : 'partner_peer'
  newItemDesc.value = type === 'agent' ? 'Specialized sub-agent added visually from Agentic Web Inspector.' : ''
  newItemUrl.value = 'https://peer-agent.example.com/agent-manifest.json'
  newItemParent.value = props.validation.topology.frontMan || props.validation.topology.agents[0]?.name || ''
}

function confirmAddModal() {
  const cleanName = newItemName.value.trim().replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase()
  if (!cleanName) return

  try {
    const bundle = cloneParsed()
    const parentAgent = bundle.network.tools?.find((t) => t.name === newItemParent.value)

    if (showModal.value === 'agent') {
      if (!Array.isArray(bundle.network.tools)) bundle.network.tools = []
      if (!bundle.network.tools.some((t) => t.name === cleanName)) {
        bundle.network.tools.push({
          name: cleanName,
          function: {
            description: newItemDesc.value.trim() || `Handles tasks for ${cleanName}.`,
            parameters: {
              type: 'object',
              properties: { query: { type: 'string' } },
              required: ['query']
            }
          },
          instructions: `You are ${cleanName}. Ground every response strictly in verified inputs and tool outputs.`,
          tools: []
        })
      }
      if (parentAgent) {
        if (!Array.isArray(parentAgent.tools)) parentAgent.tools = []
        if (!parentAgent.tools.includes(cleanName)) parentAgent.tools.push(cleanName)
      }
      selectedNodeId.value = cleanName
    } else if (showModal.value === 'action') {
      const rawAction = cleanName.replace(/^website_/, '')
      const fullAction = `website_${rawAction}`
      if (!bundle.manifest.actions) bundle.manifest.actions = { agentTools: [] }
      if (!Array.isArray(bundle.manifest.actions.agentTools)) bundle.manifest.actions.agentTools = []
      if (!bundle.manifest.actions.agentTools.includes(rawAction)) {
        bundle.manifest.actions.agentTools.push(rawAction)
      }
      if (parentAgent) {
        if (!Array.isArray(parentAgent.tools)) parentAgent.tools = []
        if (!parentAgent.tools.includes(fullAction)) parentAgent.tools.push(fullAction)
      }
    } else if (showModal.value === 'peer') {
      const netName = bundle.manifest.networks?.[0]?.name || 'default_net'
      if (!bundle.links.version) bundle.links.version = 1
      if (!bundle.links.networks) bundle.links.networks = {}
      if (!bundle.links.networks[netName]) bundle.links.networks[netName] = {}
      bundle.links.networks[netName][cleanName] = newItemUrl.value.trim()

      try {
        const origin = new URL(newItemUrl.value.trim()).origin
        if (!Array.isArray(bundle.manifest.allowed_peers)) bundle.manifest.allowed_peers = []
        if (!bundle.manifest.allowed_peers.includes(origin)) {
          bundle.manifest.allowed_peers.push(origin)
        }
      } catch {
        // validator flags invalid URL
      }

      if (parentAgent) {
        if (!Array.isArray(parentAgent.tools)) parentAgent.tools = []
        if (!parentAgent.tools.includes(cleanName)) parentAgent.tools.push(cleanName)
      }
    }

    commitClone(bundle)
    showModal.value = null
  } catch {
    showModal.value = null
  }
}
</script>

<template>
  <div class="graph-shell">
    <div class="graph-toolbar">
      <div class="graph-tools-left">
        <div class="mode-toggle">
          <button class="mt-btn" :class="{ active: viewMode === 'local' }" @click="viewMode = 'local'">
            Local Agent Graph
          </button>
          <button class="mt-btn" :class="{ active: viewMode === 'federation' }" @click="viewMode = 'federation'">
            Cross-Site Federation Map
          </button>
        </div>

        <template v-if="viewMode === 'local'">
          <button class="btn" @click="openAddModal('agent')">+ Agent</button>
          <button class="btn" @click="openAddModal('action')">+ Web Action</button>
          <button class="btn" @click="openAddModal('peer')">+ Peer Site</button>
          <button class="btn" @click="resetLayout">Auto Layout</button>
        </template>

        <template v-else>
          <button class="btn btn-primary" :disabled="isCrawling" @click="runFederationCrawl">
            {{ isCrawling ? 'Crawling Peers...' : 'Crawl Live Federation' }}
          </button>
        </template>
      </div>

      <div class="graph-tools-right">
        <button
          v-if="validation.counts.errors > 0 || validation.counts.warnings > 0"
          class="btn btn-fix"
          @click="emit('auto-fix')"
        >
          Auto-Fix Issues ({{ validation.counts.errors + validation.counts.warnings }})
        </button>
      </div>
    </div>

    <!-- MODE 1: LOCAL INTERACTIVE AGENT GRAPH -->
    <template v-if="viewMode === 'local'">
      <div class="graph-legend">
        <span class="leg-item"><i class="leg-line internal"></i> Internal Delegation</span>
        <span class="leg-item"><i class="leg-line website"></i> Website Action</span>
        <span class="leg-item"><i class="leg-line peer"></i> Cross-Site Peer</span>
        <span class="leg-item"><i class="leg-line cycle"></i> Circular Error</span>
        <span class="leg-tip">Drag node untuk geser • Klik node agen untuk edit koneksi</span>
      </div>

      <div class="graph-body">
        <div
          class="graph-canvas-wrap"
          @pointermove="onPointerMove"
          @pointerup="endDrag"
          @pointerleave="endDrag"
        >
          <svg ref="svgRef" class="graph-svg" width="960" height="580">
            <defs>
              <pattern id="gridDots" width="22" height="22" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="1" fill="#232e3f" />
              </pattern>
              <marker id="arrow-internal" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
              </marker>
              <marker id="arrow-website" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#22c55e" />
              </marker>
              <marker id="arrow-peer" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#a855f7" />
              </marker>
              <marker id="arrow-cycle" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444" />
              </marker>
            </defs>

            <rect width="100%" height="100%" fill="url(#gridDots)" @click="selectedNodeId = null" />

            <g>
              <path
                v-for="edge in renderedEdges"
                :key="edge.id"
                :d="edge.path"
                class="graph-edge"
                :class="edge.kind"
                :marker-end="`url(#arrow-${edge.kind === 'remote' ? 'peer' : edge.kind})`"
              />
            </g>

            <g
              v-for="node in graphNodes"
              :key="node.id"
              class="graph-node"
              :class="[node.kind, { selected: selectedNodeId === node.id }]"
              :transform="`translate(${(positions[node.id]?.x ?? node.defaultX)}, ${(positions[node.id]?.y ?? node.defaultY)})`"
              @pointerdown.stop="startDrag($event, node.id)"
            >
              <rect :width="NODE_W" :height="NODE_H" rx="8" ry="8" class="node-box" />
              <rect width="4" :height="NODE_H" rx="2" class="node-strip" />
              <text x="14" y="21" class="node-sub">{{ node.subtitle }}</text>
              <text x="14" y="42" class="node-title">{{ node.label }}</text>
              <text x="14" y="60" class="node-desc">
                {{ (node.desc || '').length > 30 ? (node.desc || '').slice(0, 30) + '…' : (node.desc || 'No description') }}
              </text>
            </g>
          </svg>
        </div>

        <div v-if="selectedAgentObj" class="node-drawer">
          <div class="drawer-head">
            <div>
              <span class="badge info" style="margin-right: 8px;">AGENT NODE</span>
              <strong style="font-family: var(--font-mono);">{{ selectedAgentObj.name }}</strong>
            </div>
            <div style="display:flex; gap:6px;">
              <button
                v-if="validation.topology.frontMan !== selectedAgentObj.name"
                class="btn"
                @click="setAsFrontMan(selectedAgentObj.name)"
              >
                Set as front_man
              </button>
              <button class="btn btn-danger" @click="deleteSelectedAgent">Delete Agent</button>
              <button class="btn" @click="selectedNodeId = null">Close</button>
            </div>
          </div>

          <div class="drawer-grid">
            <div>
              <label class="drawer-label">Function Description</label>
              <input
                class="drawer-input"
                :value="selectedAgentObj.function?.description || ''"
                @input="updateSelectedAgentField('description', $event.target.value)"
              />
              <label class="drawer-label" style="margin-top: 8px;">Instructions (System Prompt)</label>
              <textarea
                class="drawer-textarea"
                rows="2"
                :value="selectedAgentObj.instructions || ''"
                @input="updateSelectedAgentField('instructions', $event.target.value)"
              ></textarea>
            </div>

            <div>
              <label class="drawer-label">Connected Tools / Delegations (klik untuk hubungkan/putus)</label>
              <div class="conn-chips">
                <button
                  v-for="t in availableTargetsForSelected"
                  :key="t.id"
                  class="conn-chip"
                  :class="[t.kind, { linked: (selectedAgentObj.tools || []).includes(t.id) }]"
                  @click="toggleToolEdge(t.id)"
                >
                  {{ (selectedAgentObj.tools || []).includes(t.id) ? '✓' : '+' }} {{ t.label }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- MODE 2: CROSS-SITE FEDERATION MAP -->
    <template v-else>
      <div class="fed-shell">
        <div v-if="isCrawling" class="fed-loading">
          Merayapi origin peer dari links.json via CORS secara live...
        </div>

        <template v-else-if="federationData">
          <div class="fed-stats">
            <div class="fed-stat">
              <span class="fed-stat-val">{{ federationData.summary.totalSites }}</span>
              <span class="fed-stat-lbl">Sites Mapped</span>
            </div>
            <div class="fed-stat">
              <span class="fed-stat-val" style="color: var(--pass);">{{ federationData.summary.onlinePeers }}</span>
              <span class="fed-stat-lbl">CORS Online Peers</span>
            </div>
            <div class="fed-stat">
              <span class="fed-stat-val" style="color: var(--warn);">{{ federationData.summary.blockedOrOffline }}</span>
              <span class="fed-stat-lbl">Offline / CORS Blocked</span>
            </div>
            <div class="fed-stat">
              <span class="fed-stat-val" style="color: var(--err);">{{ federationData.summary.policyViolations }}</span>
              <span class="fed-stat-lbl">Policy Violations</span>
            </div>
          </div>

          <div class="fed-canvas">
            <!-- Root Site Card -->
            <div class="fed-col">
              <div class="section-label">Host Origin (Depth 0)</div>
              <div class="fed-site-card self">
                <div class="fed-card-top">
                  <span class="badge info">HOST SITE</span>
                  <span class="badge pass">LOCAL WORKSPACE</span>
                </div>
                <div class="fed-brand">{{ federationData.sites[0].brand }}</div>
                <div class="fed-origin">{{ federationData.sites[0].origin }}</div>
                <div class="fed-meta">
                  <span>front_man: <b>{{ federationData.sites[0].frontMan }}</b></span>
                  <span>{{ federationData.sites[0].agentCount }} agents</span>
                </div>
              </div>
            </div>

            <div class="fed-arrow-col">
              <div class="fed-arrow-line"></div>
              <span class="fed-arrow-lbl">links.json<br/>+ CORS</span>
              <div class="fed-arrow-line"></div>
            </div>

            <!-- Peer Sites Column -->
            <div class="fed-col">
              <div class="section-label">Connected Cross-Site Peers (Depth 1)</div>

              <div v-if="federationData.sites.length <= 1" class="fed-empty">
                Workspace ini belum memiliki peer lintas situs di <code>links.json</code>. Pilih preset <strong>Cross-Site Peer Network</strong> atau tambah peer lewat <strong>+ Peer Site</strong>.
              </div>

              <div v-else class="fed-peer-list">
                <div
                  v-for="site in federationData.sites.slice(1)"
                  :key="site.id"
                  class="fed-site-card"
                  :class="site.status"
                >
                  <div class="fed-card-top">
                    <span class="badge" :class="site.corsReady ? 'pass' : 'error'">
                      {{ site.corsReady ? `CORS OK • HTTP ${site.httpStatus} (${site.latencyMs}ms)` : site.status.toUpperCase() }}
                    </span>
                    <span class="badge" :class="site.policyStatus === 'allowed' ? 'info' : 'error'">
                      policy: {{ site.policyStatus }}
                    </span>
                  </div>
                  <div class="fed-brand">
                    {{ site.brand }} <span class="fed-alias">({{ site.alias }})</span>
                  </div>
                  <div class="fed-origin">{{ site.origin }}</div>
                  <div class="fed-meta">
                    <span>front_man: <b>{{ site.frontMan }}</b></span>
                    <span>{{ site.agentCount }} agents</span>
                  </div>
                  <div v-if="site.error" class="fed-err">{{ site.error }}</div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>
    </template>

    <!-- Add Node Modal -->
    <div v-if="showModal" class="modal-backdrop" @click.self="showModal = null">
      <div class="modal-card">
        <div class="modal-title">
          {{
            showModal === 'agent'
              ? 'Tambah Sub-Agent Baru'
              : showModal === 'action'
                ? 'Tambah Website Action Baru'
                : 'Hubungkan Peer Site Lintas Domain'
          }}
        </div>

        <label class="drawer-label">
          {{ showModal === 'peer' ? 'Alias Peer (snake_case)' : 'Nama (snake_case)' }}
        </label>
        <input v-model="newItemName" class="drawer-input" placeholder="contoh: manifest_checker" />

        <template v-if="showModal === 'agent'">
          <label class="drawer-label" style="margin-top: 10px;">Deskripsi Tugas</label>
          <input v-model="newItemDesc" class="drawer-input" />
        </template>

        <template v-if="showModal === 'peer'">
          <label class="drawer-label" style="margin-top: 10px;">URL Manifest Peer (HTTPS / localhost)</label>
          <input v-model="newItemUrl" class="drawer-input" />
          <div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">
            Origin otomatis ditambahkan ke <code>allowed_peers</code> dan alias ditulis ke <code>links.json</code>.
          </div>
        </template>

        <label class="drawer-label" style="margin-top: 10px;">Hubungkan dari Agen Induk</label>
        <select v-model="newItemParent" class="drawer-input">
          <option value="">(Tidak dihubungkan dulu)</option>
          <option v-for="a in validation.topology.agents" :key="a.name" :value="a.name">
            {{ a.name }}
          </option>
        </select>

        <div class="modal-actions">
          <button class="btn" @click="showModal = null">Batal</button>
          <button class="btn btn-primary" @click="confirmAddModal">Tambahkan ke JSON</button>
        </div>
      </div>
    </div>
  </div>
</template>