<script setup>
import { ref, computed, nextTick } from 'vue'
import { PRESETS } from './presets/index.js'
import { inspectRemoteSite, validateWorkspace } from './core/validator.js'
import { exportDeployBundle } from './core/exporter.js'
import { buildConformanceBadgeSvg, buildBadgeMarkdown, buildAuditMarkdown } from './core/reportGenerator.js'
import VisualGraph from './components/VisualGraph.vue'
import DiffViewer from './components/DiffViewer.vue'
import RuntimeSandbox from './components/RuntimeSandbox.vue'
import CommunityHub from './components/CommunityHub.vue'

const defaultOrigin =
  typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'http://localhost:5173'

const targetUrl = ref(defaultOrigin)
const isProbing = ref(false)
const probeError = ref('')
const corsReport = ref(null)

const activePresetId = ref(PRESETS[0].id)
const workspaceMode = ref('editor')
const activeTab = ref('manifest')
const filterSeverity = ref('all')

const manifestRaw = ref(JSON.stringify(PRESETS[0].manifest, null, 2))
const networkRaw = ref(JSON.stringify(PRESETS[0].network, null, 2))
const linksRaw = ref(JSON.stringify(PRESETS[0].links, null, 2))

const baseline = ref({
  manifestRaw: manifestRaw.value,
  networkRaw: networkRaw.value,
  linksRaw: linksRaw.value
})

// Editor refs for Line Numbers & Jump-to-Error
const editorRef = ref(null)
const gutterRef = ref(null)
const fileInputRef = ref(null)
const highlightedLine = ref(null)

// Persistent Local Workspaces (localStorage)
const STORAGE_KEY = 'awi_saved_projects_v1'
function loadSavedProjectsFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}
const savedProjects = ref(loadSavedProjectsFromStorage())
const showSaveModal = ref(false)
const newProjectName = ref('')

// Report & Badge Modal
const showReportModal = ref(false)
const copiedBadge = ref(false)

const currentEditorValue = computed({
  get() {
    if (activeTab.value === 'manifest') return manifestRaw.value
    if (activeTab.value === 'network') return networkRaw.value
    return linksRaw.value
  },
  set(val) {
    activePresetId.value = 'custom'
    highlightedLine.value = null
    if (activeTab.value === 'manifest') manifestRaw.value = val
    else if (activeTab.value === 'network') networkRaw.value = val
    else linksRaw.value = val
  }
})

const lineCount = computed(() => Math.max(1, currentEditorValue.value.split('\n').length))

function syncGutterScroll() {
  if (gutterRef.value && editorRef.value) {
    gutterRef.value.scrollTop = editorRef.value.scrollTop
  }
}

const validation = computed(() =>
  validateWorkspace({
    manifestRaw: manifestRaw.value,
    networkRaw: networkRaw.value,
    linksRaw: linksRaw.value,
    corsReport: corsReport.value
  })
)

const badgeSvg = computed(() =>
  buildConformanceBadgeSvg({ score: validation.value.score, status: validation.value.status })
)

const badgeMarkdown = computed(() =>
  buildBadgeMarkdown({
    score: validation.value.score,
    status: validation.value.status,
    inspectorOrigin: defaultOrigin
  })
)

const hasPendingDiff = computed(
  () =>
    baseline.value.manifestRaw !== manifestRaw.value ||
    baseline.value.networkRaw !== networkRaw.value ||
    baseline.value.linksRaw !== linksRaw.value
)

const filteredChecks = computed(() => {
  if (filterSeverity.value === 'all') return validation.value.checks
  return validation.value.checks.filter((c) => c.severity === filterSeverity.value)
})

function snapshotBaseline() {
  baseline.value = {
    manifestRaw: manifestRaw.value,
    networkRaw: networkRaw.value,
    linksRaw: linksRaw.value
  }
}

function resetToBaseline() {
  manifestRaw.value = baseline.value.manifestRaw
  networkRaw.value = baseline.value.networkRaw
  linksRaw.value = baseline.value.linksRaw
}

function loadPreset(preset) {
  activePresetId.value = preset.id
  corsReport.value = null
  probeError.value = ''
  highlightedLine.value = null
  manifestRaw.value = JSON.stringify(preset.manifest, null, 2)
  networkRaw.value = JSON.stringify(preset.network, null, 2)
  linksRaw.value = JSON.stringify(preset.links, null, 2)
  snapshotBaseline()
}

// Local Workspace Persistence
function openSaveProjectModal() {
  newProjectName.value = validation.value.parsed?.manifest?.brand?.name || 'My Agentic Site'
  showSaveModal.value = true
}

function confirmSaveProject() {
  const name = newProjectName.value.trim()
  if (!name) return
  const entry = {
    id: `proj_${Date.now()}`,
    name,
    score: validation.value.score,
    updatedAt: new Date().toLocaleDateString('id-ID'),
    manifestRaw: manifestRaw.value,
    networkRaw: networkRaw.value,
    linksRaw: linksRaw.value
  }
  savedProjects.value = [entry, ...savedProjects.value.filter((p) => p.name !== name)].slice(0, 12)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(savedProjects.value))
  activePresetId.value = entry.id
  showSaveModal.value = false
}

function loadSavedProject(proj) {
  activePresetId.value = proj.id
  corsReport.value = null
  manifestRaw.value = proj.manifestRaw
  networkRaw.value = proj.networkRaw
  linksRaw.value = proj.linksRaw
  snapshotBaseline()
}

function deleteSavedProject(id) {
  savedProjects.value = savedProjects.value.filter((p) => p.id !== id)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(savedProjects.value))
}

// Import Local JSON file into active tab
function triggerImportJson() {
  fileInputRef.value?.click()
}

function handleImportFile(evt) {
  const file = evt.target.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    const text = formatIfJson(String(reader.result || ''))
    const lower = file.name.toLowerCase()
    if (lower.includes('manifest')) activeTab.value = 'manifest'
    else if (lower.includes('network')) activeTab.value = 'network'
    else if (lower.includes('links')) activeTab.value = 'links'
    currentEditorValue.value = text
    workspaceMode.value = 'editor'
  }
  reader.readAsText(file)
  evt.target.value = ''
}

// Jump-to-Error when clicking any audit check card
async function jumpToIssue(item) {
  if (item.file === '.network.json') activeTab.value = 'network'
  else if (item.file === 'links.json') activeTab.value = 'links'
  else activeTab.value = 'manifest'

  workspaceMode.value = 'editor'
  await nextTick()

  const text = currentEditorValue.value
  const lines = text.split('\n')
  let targetLineIdx = 0

  // Extract meaningful search token from path or message
  const pathParts = (item.path || '').replace(/\[\d+\]/g, '').split('.').filter(Boolean)
  const quotedInMsg = item.message.match(/"([^"]+)"/)?.[1]
  const candidates = [
    quotedInMsg,
    pathParts[pathParts.length - 1],
    pathParts[0]
  ].filter((t) => t && t !== '$' && t !== 'tools')

  for (const token of candidates) {
    const idx = lines.findIndex((l) => l.includes(token))
    if (idx !== -1) {
      targetLineIdx = idx
      break
    }
  }

  highlightedLine.value = targetLineIdx + 1

  if (editorRef.value) {
    let charStart = 0
    for (let i = 0; i < targetLineIdx; i++) charStart += lines[i].length + 1
    const charEnd = charStart + lines[targetLineIdx].length
    editorRef.value.focus()
    editorRef.value.setSelectionRange(charStart, charEnd)
    editorRef.value.scrollTop = Math.max(0, targetLineIdx * 20 - 100)
    syncGutterScroll()
  }
}

function handleGraphUpdate(updated) {
  activePresetId.value = 'custom'
  manifestRaw.value = updated.manifestRaw
  networkRaw.value = updated.networkRaw
  linksRaw.value = updated.linksRaw
}

function runQuickAutoFix(switchToDiff = true) {
  try {
    const manifest = JSON.parse(manifestRaw.value)
    const network = JSON.parse(networkRaw.value)
    const links = linksRaw.value.trim() ? JSON.parse(linksRaw.value) : { version: 1, networks: {} }

    manifest.spec_version = '0.3'
    if (!manifest.llm_router) manifest.llm_router = { mode: 'byok', default_provider: 'gemini' }
    if (!manifest.llm_router.mode) manifest.llm_router.mode = 'byok'

    for (const key of Object.keys(manifest.llm_router)) {
      const val = String(manifest.llm_router[key] || '')
      if (/AIza[0-9A-Za-z\-_]{20,}|\bsk-[a-zA-Z0-9\-_]{20,}/.test(val)) {
        delete manifest.llm_router[key]
      }
    }

    if (!manifest.peer_policy || !['closed', 'open'].includes(manifest.peer_policy.mode)) {
      manifest.peer_policy = { mode: 'closed', deny_origins: [] }
    }
    if (!Array.isArray(manifest.allowed_peers)) manifest.allowed_peers = []

    const agents = Array.isArray(network.tools) ? network.tools : []
    const agentNames = new Set(agents.map((a) => a.name))
    const primaryNet = manifest.networks?.[0]
    if (primaryNet && agents.length > 0 && !agentNames.has(primaryNet.front_man)) {
      primaryNet.front_man = agents[0].name
    }

    const netLinks = primaryNet?.name ? (links.networks?.[primaryNet.name] || {}) : {}
    for (const target of Object.values(netLinks)) {
      const targetUrl = typeof target === 'string' ? target : target?.url || ''
      try {
        const origin = new URL(targetUrl).origin
        if (!manifest.allowed_peers.includes(origin)) manifest.allowed_peers.push(origin)
      } catch {
        // skip
      }
    }

    if (!manifest.actions) manifest.actions = { agentTools: [] }
    if (!Array.isArray(manifest.actions.agentTools)) manifest.actions.agentTools = []
    for (const a of agents) {
      for (const ref of a.tools || []) {
        if (ref.startsWith('website_')) {
          const raw = ref.replace(/^website_/, '')
          if (!manifest.actions.agentTools.includes(raw) && !manifest.actions.agentTools.includes(ref)) {
            manifest.actions.agentTools.push(raw)
          }
        }
      }
    }

    const visited = new Set()
    const stack = new Set()
    const mapByName = new Map(agents.map((a) => [a.name, a]))
    function breakCycles(name) {
      visited.add(name)
      stack.add(name)
      const node = mapByName.get(name)
      if (node && Array.isArray(node.tools)) {
        node.tools = node.tools.filter((ref) => {
          if (!agentNames.has(ref)) return true
          if (stack.has(ref)) return false
          if (!visited.has(ref)) breakCycles(ref)
          return true
        })
      }
      stack.delete(name)
    }
    for (const a of agents) {
      if (!visited.has(a.name)) breakCycles(a.name)
    }

    manifestRaw.value = JSON.stringify(manifest, null, 2)
    networkRaw.value = JSON.stringify(network, null, 2)
    linksRaw.value = JSON.stringify(links, null, 2)
    activePresetId.value = 'custom'
    if (switchToDiff) workspaceMode.value = 'diff'
  } catch {
    // ignore syntax error
  }
}

async function runLiveInspect() {
  probeError.value = ''
  isProbing.value = true
  try {
    const report = await inspectRemoteSite(targetUrl.value)
    corsReport.value = report
    activePresetId.value = 'remote'
    if (report.files.manifestRaw) manifestRaw.value = formatIfJson(report.files.manifestRaw)
    if (report.files.networkRaw) networkRaw.value = formatIfJson(report.files.networkRaw)
    if (report.files.linksRaw) linksRaw.value = formatIfJson(report.files.linksRaw)
    snapshotBaseline()
  } catch (err) {
    probeError.value = err.message
  } finally {
    isProbing.value = false
  }
}

function formatIfJson(text) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

function formatActiveTab() {
  currentEditorValue.value = formatIfJson(currentEditorValue.value)
}

function handleExportZip() {
  exportDeployBundle({
    manifestRaw: manifestRaw.value,
    networkRaw: networkRaw.value,
    linksRaw: linksRaw.value
  })
}

async function copyBadgeMd() {
  try {
    await navigator.clipboard.writeText(badgeMarkdown.value)
    copiedBadge.value = true
    setTimeout(() => { copiedBadge.value = false }, 1800)
  } catch {
    // ignore
  }
}

function downloadMarkdownReport() {
  const md = buildAuditMarkdown({
    validation: validation.value,
    corsReport: corsReport.value,
    inspectorOrigin: defaultOrigin
  })
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'open-agentic-web-audit-report.md'
  a.click()
  URL.revokeObjectURL(url)
}

function downloadBadgeSvg() {
  const blob = new Blob([badgeSvg.value], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'open-agentic-web-badge.svg'
  a.click()
  URL.revokeObjectURL(url)
}
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand-group">
        <div class="brand-mark">AW</div>
        <div>
          <div class="brand-title">Agentic Web Inspector</div>
          <div class="brand-sub">MVP Profile 0.3 • Conformance & Generator</div>
        </div>
      </div>

      <form class="url-bar" @submit.prevent="runLiveInspect">
        <span class="url-prefix">TARGET URL</span>
        <input v-model="targetUrl" type="text" class="url-input" placeholder="https://agent-site.example.com" />
        <button type="submit" class="btn btn-primary" :disabled="isProbing">
          {{ isProbing ? 'Probing...' : 'Inspect Live' }}
        </button>
      </form>

      <div class="stage-pills">
        <button class="stage-pill" :class="{ active: workspaceMode === 'editor' }" @click="workspaceMode = 'editor'">
          1. Inspector
        </button>
        <button class="stage-pill" :class="{ active: workspaceMode === 'graph' }" @click="workspaceMode = 'graph'">
          2. Graph & Fed
        </button>
        <button class="stage-pill" :class="{ active: workspaceMode === 'diff' }" @click="workspaceMode = 'diff'">
          Diff {{ hasPendingDiff ? '●' : '' }}
        </button>
        <button class="stage-pill" :class="{ active: workspaceMode === 'runtime' }" @click="workspaceMode = 'runtime'">
          3. Runtime
        </button>
        <button class="stage-pill" :class="{ active: workspaceMode === 'hub' }" @click="workspaceMode = 'hub'">
          4. Public & CLI
        </button>
      </div>
    </header>

    <main class="workspace">
      <aside class="sidebar">
        <div>
          <div class="section-label">Quick Presets (Siap Uji)</div>
          <div class="preset-list">
            <button
              v-for="preset in PRESETS"
              :key="preset.id"
              class="preset-card"
              :class="{ selected: activePresetId === preset.id }"
              @click="loadPreset(preset)"
            >
              <div class="preset-header">
                <span class="preset-name">{{ preset.label }}</span>
                <span class="badge" :class="preset.badgeType">{{ preset.badge }}</span>
              </div>
              <p class="preset-desc">{{ preset.description }}</p>
            </button>
          </div>
        </div>

        <!-- Local Saved Projects -->
        <div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:7px;">
            <span class="section-label" style="margin-bottom:0;">Saved Local Projects</span>
            <button class="mini-link-btn" @click="openSaveProjectModal">+ Save</button>
          </div>
          <div v-if="savedProjects.length === 0" class="saved-empty">
            Belum ada proyek tersimpan offline.
          </div>
          <div v-else class="saved-list">
            <div
              v-for="proj in savedProjects"
              :key="proj.id"
              class="saved-item"
              :class="{ selected: activePresetId === proj.id }"
              @click="loadSavedProject(proj)"
            >
              <div class="saved-name">{{ proj.name }}</div>
              <div class="saved-actions">
                <span class="badge info">{{ proj.score }}</span>
                <button class="saved-del" title="Hapus" @click.stop="deleteSavedProject(proj.id)">×</button>
              </div>
            </div>
          </div>
        </div>

        <div>
          <div class="section-label">Detected Topology</div>
          <div class="topology-grid">
            <div class="metric-box">
              <div class="metric-val">{{ validation.topology.agents.length }}</div>
              <div class="metric-key">Agents</div>
            </div>
            <div class="metric-box">
              <div class="metric-val">{{ validation.topology.edges.length }}</div>
              <div class="metric-key">Connections</div>
            </div>
            <div class="metric-box">
              <div class="metric-val">{{ validation.topology.websiteActions.length }}</div>
              <div class="metric-key">Web Actions</div>
            </div>
            <div class="metric-box">
              <div class="metric-val">{{ validation.topology.peerLinks.length }}</div>
              <div class="metric-key">Peer Links</div>
            </div>
          </div>
        </div>

        <div style="margin-top: auto; display: flex; flex-direction: column; gap: 6px;">
          <button class="btn" style="width: 100%; justify-content: center;" @click="openSaveProjectModal">
            Save Workspace (Offline)
          </button>
          <button class="btn btn-primary" style="width: 100%; justify-content: center;" @click="handleExportZip">
            Export Deploy Bundle (.zip)
          </button>
        </div>
      </aside>

      <section class="editor-pane">
        <template v-if="workspaceMode === 'editor'">
          <div class="tab-strip">
            <div class="tabs">
              <button class="tab-btn" :class="{ active: activeTab === 'manifest' }" @click="activeTab = 'manifest'">
                agent-manifest.json
              </button>
              <button class="tab-btn" :class="{ active: activeTab === 'network' }" @click="activeTab = 'network'">
                .network.json
              </button>
              <button class="tab-btn" :class="{ active: activeTab === 'links' }" @click="activeTab = 'links'">
                links.json
              </button>
            </div>
            <div class="editor-actions">
              <input ref="fileInputRef" type="file" accept=".json" style="display:none" @change="handleImportFile" />
              <button v-if="validation.counts.errors > 0" class="btn btn-fix" @click="runQuickAutoFix(true)">
                Auto-Fix & Diff
              </button>
              <button class="btn" @click="triggerImportJson">Import .json</button>
              <button class="btn" @click="formatActiveTab">Format</button>
            </div>
          </div>

          <div class="code-editor-wrap">
            <div ref="gutterRef" class="line-gutter" aria-hidden="true">
              <div
                v-for="n in lineCount"
                :key="n"
                class="gutter-num"
                :class="{ hl: highlightedLine === n }"
              >
                {{ n }}
              </div>
            </div>
            <textarea
              ref="editorRef"
              v-model="currentEditorValue"
              class="code-editor"
              spellcheck="false"
              placeholder="Tempel isi file JSON di sini..."
              @scroll="syncGutterScroll"
            ></textarea>
          </div>

          <div class="editor-footer">
            <span>Tip: Klik kartu Error/Warn di kanan untuk langsung melompat ke baris JSON terkait</span>
            <span>{{ lineCount }} lines</span>
          </div>
        </template>

        <VisualGraph :links-raw="linksRaw" :manifest-raw="manifestRaw" :network-raw="networkRaw" :validation="validation" @auto-fix="runQuickAutoFix(true)" @update-files="handleGraphUpdate" v-else-if="workspaceMode === 'graph'"/>

        <DiffViewer :baseline="baseline" :current="{ manifestRaw, networkRaw, linksRaw }" @commit-baseline="snapshotBaseline" @reset-baseline="resetToBaseline" v-else-if="workspaceMode === 'diff'"/>

        <RuntimeSandbox :links-raw="linksRaw" :manifest-raw="manifestRaw" :network-raw="networkRaw" :validation="validation" @open-diff="workspaceMode = 'diff'" @trigger-auto-fix="runQuickAutoFix(false)" v-else-if="workspaceMode === 'runtime'"/>

        <CommunityHub v-else/>
      </section>

      <aside class="audit-pane">
        <div class="score-header">
          <div class="score-meta">
            <div class="score-title">Conformance Audit Report</div>
            <div class="score-counts">
              <span style="color: var(--err)">{{ validation.counts.errors }} Errors</span>
              <span style="color: var(--warn)">{{ validation.counts.warnings }} Warnings</span>
              <span style="color: var(--pass)">{{ validation.counts.passed }} Passed</span>
            </div>
          </div>
          <div class="score-num" :class="validation.status">
            {{ validation.score }}<span style="font-size: 13px; opacity: 0.7">/100</span>
          </div>
        </div>

        <div class="report-bar">
          <button class="btn" style="flex:1; justify-content:center;" @click="showReportModal = true">
            Audit Report & README Badge
          </button>
        </div>

        <div v-if="probeError" class="cors-card" style="border-color: var(--err); color: var(--err);">
          {{ probeError }}
        </div>

        <div v-if="corsReport" class="cors-card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <strong>Live CORS & Origin Probe</strong>
            <span class="badge" :class="corsReport.probes.manifest?.ok ? 'pass' : 'error'">
              {{ corsReport.probes.manifest?.ok ? 'CORS READY' : 'BLOCKED / FAIL' }}
            </span>
          </div>
          <div class="cors-row">
            <span>Origin</span>
            <span>{{ corsReport.origin }}</span>
          </div>
          <div class="cors-row">
            <span>Manifest</span>
            <span>
              {{ corsReport.probes.manifest?.ok ? `HTTP ${corsReport.probes.manifest.status} (${corsReport.probes.manifest.latencyMs}ms)` : corsReport.probes.manifest?.error }}
            </span>
          </div>
          <div v-if="corsReport.probes.network" class="cors-row">
            <span>Network</span>
            <span>
              {{ corsReport.probes.network.ok ? `HTTP ${corsReport.probes.network.status} (${corsReport.probes.network.latencyMs}ms)` : corsReport.probes.network.error }}
            </span>
          </div>
          <div v-if="corsReport.probes.links" class="cors-row">
            <span>Links</span>
            <span>
              {{ corsReport.probes.links.ok ? `HTTP ${corsReport.probes.links.status} (${corsReport.probes.links.latencyMs}ms)` : corsReport.probes.links.error }}
            </span>
          </div>
        </div>

        <div class="filter-bar">
          <button class="filter-btn" :class="{ active: filterSeverity === 'all' }" @click="filterSeverity = 'all'">
            Semua ({{ validation.checks.length }})
          </button>
          <button class="filter-btn" :class="{ active: filterSeverity === 'error' }" @click="filterSeverity = 'error'">
            Error ({{ validation.counts.errors }})
          </button>
          <button class="filter-btn" :class="{ active: filterSeverity === 'warn' }" @click="filterSeverity = 'warn'">
            Warn ({{ validation.counts.warnings }})
          </button>
          <button class="filter-btn" :class="{ active: filterSeverity === 'pass' }" @click="filterSeverity = 'pass'">
            Pass ({{ validation.counts.passed }})
          </button>
        </div>

        <div class="checks-list">
          <div
            v-for="item in filteredChecks"
            :key="item.id"
            class="check-item clickable"
            :class="item.severity"
            title="Klik untuk lompat ke baris JSON terkait"
            @click="jumpToIssue(item)"
          >
            <div class="check-top">
              <span class="check-code">{{ item.code }}</span>
              <span class="check-loc">{{ item.file }} → {{ item.path }}</span>
            </div>
            <div class="check-msg">{{ item.message }}</div>
            <div v-if="item.fixHint" class="check-fix">
              <strong>Saran Perbaikan:</strong> {{ item.fixHint }}
            </div>
          </div>
        </div>
      </aside>
    </main>

    <!-- Save Local Workspace Modal -->
    <div v-if="showSaveModal" class="modal-backdrop" @click.self="showSaveModal = false">
      <div class="modal-card">
        <div class="modal-title">Simpan Workspace ke Browser (Offline)</div>
        <label class="drawer-label">Nama Proyek</label>
        <input v-model="newProjectName" class="drawer-input" placeholder="contoh: Aceh Travel Agentic Site" @keyup.enter="confirmSaveProject" />
        <div style="font-size: 11px; color: var(--text-muted); margin-top: 6px;">
          Disimpan permanen di <code>localStorage</code> browser ini (tidak dikirim ke server).
        </div>
        <div class="modal-actions">
          <button class="btn" @click="showSaveModal = false">Batal</button>
          <button class="btn btn-primary" @click="confirmSaveProject">Simpan Proyek</button>
        </div>
      </div>
    </div>

    <!-- Audit Report & README Badge Modal -->
    <div v-if="showReportModal" class="modal-backdrop" @click.self="showReportModal = false">
      <div class="modal-card" style="width: 490px; max-width: 94%;">
        <div class="modal-title">Conformance Badge & Audit Report</div>
        <p style="font-size: 12px; color: var(--text-muted); margin-bottom: 12px;">
          Sematkan badge kepatuhan MVP 0.3 ini di <code>README.md</code> repositori proyek Anda atau unduh laporan audit lengkapnya.
        </p>

        <div class="badge-preview-box" v-html="badgeSvg"></div>

        <label class="drawer-label" style="margin-top: 12px;">README.md Markdown Snippet</label>
        <pre class="hub-code" style="font-size: 11px;">{{ badgeMarkdown }}</pre>

        <div class="modal-actions" style="justify-content: space-between;">
          <div style="display:flex; gap:6px;">
            <button class="btn" @click="downloadBadgeSvg">Download SVG</button>
            <button class="btn" @click="downloadMarkdownReport">Download Report (.md)</button>
          </div>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-primary" @click="copyBadgeMd">
              {{ copiedBadge ? 'Copied!' : 'Copy Markdown' }}
            </button>
            <button class="btn" @click="showReportModal = false">Tutup</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>