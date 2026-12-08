<script setup>
import { ref, computed, watch } from 'vue'
import { runAgentNetwork } from '../core/runtime.js'
import { runPolicyStressTests } from '../core/securityTests.js'
import { PRESETS } from '../presets/index.js'

const props = defineProps({
  validation: { type: Object, required: true },
  manifestRaw: { type: String, required: true },
  networkRaw: { type: String, required: true },
  linksRaw: { type: String, required: true }
})

const emit = defineEmits(['trigger-auto-fix', 'open-diff'])

const targetSuite = ref('workspace')
const provider = ref('simulator')
const apiKey = ref(sessionStorage.getItem('awi_byok_key') || '')
const model = ref('gemini-2.5-flash')

watch(provider, (p) => {
  if (p === 'gemini') model.value = 'gemini-2.5-flash'
  else if (p === 'openai') model.value = 'gpt-4o-mini'
  else if (p === 'openrouter') model.value = 'google/gemini-2.5-flash'
})

watch(apiKey, (val) => {
  if (val) sessionStorage.setItem('awi_byok_key', val)
  else sessionStorage.removeItem('awi_byok_key')
})

const promptInput = ref('')
const isRunning = ref(false)
const chatMessages = ref([
  {
    id: 'welcome',
    role: 'system',
    text: 'Browser Runtime Sandbox siap. Pilih mode Offline Simulator (tanpa API key) atau masukkan API key Gemini / OpenAI / OpenRouter (BYOK) Anda sendiri. Perhatikan Live Execution Strip di atas yang menyala mengikuti setiap hop agen.'
  }
])
const traceLogs = ref([])
const sessionApprovedOrigins = ref(new Set())
const pendingConsent = ref(null)

// Live Execution Visualizer Node States: { [nodeName]: 'idle' | 'active' | 'done' | 'waiting' | 'error' }
const nodeStates = ref({})

// Automated Policy Stress Test state
const stressReport = ref(null)
const showStressDrawer = ref(false)

function executeStressTest() {
  stressReport.value = runPolicyStressTests({
    manifestRaw: props.manifestRaw,
    networkRaw: props.networkRaw,
    linksRaw: props.linksRaw,
    validation: props.validation
  })
  showStressDrawer.value = true
}

function requestVisitorConsent(details) {
  nodeStates.value = { ...nodeStates.value, [details.alias]: 'waiting' }
  return new Promise((resolve) => {
    pendingConsent.value = { ...details, resolve }
  })
}

function respondConsent(allowed, rememberForSession = false) {
  if (!pendingConsent.value) return
  const { resolve, alias } = pendingConsent.value
  pendingConsent.value = null
  nodeStates.value = { ...nodeStates.value, [alias]: allowed ? 'active' : 'error' }
  resolve({ allowed, rememberForSession })
}

const activeBundle = computed(() => {
  if (targetSuite.value === 'builtin') {
    const selfPreset = PRESETS[0]
    return {
      label: 'Built-in Agent (inspector_suite)',
      manifest: selfPreset.manifest,
      network: selfPreset.network,
      links: selfPreset.links
    }
  }
  return {
    label: props.validation.parsed?.manifest?.brand?.name || 'Active Workspace',
    manifest: props.validation.parsed?.manifest,
    network: props.validation.parsed?.network,
    links: props.validation.parsed?.links
  }
})

// Compute live strip nodes for the active target bundle
const visualizerNodes = computed(() => {
  const b = activeBundle.value
  const list = []
  const frontMan = b.manifest?.networks?.[0]?.front_man
  const agents = b.network?.tools || []

  for (const a of agents) {
    list.push({
      id: a.name,
      label: a.name,
      kind: a.name === frontMan ? 'front_man' : 'agent'
    })
  }
  for (const act of b.manifest?.actions?.agentTools || []) {
    const full = act.startsWith('website_') ? act : `website_${act}`
    list.push({ id: full, label: full, kind: 'website' })
  }
  const netName = b.manifest?.networks?.[0]?.name
  const netLinks = netName ? (b.links?.networks?.[netName] || {}) : {}
  for (const alias of Object.keys(netLinks)) {
    list.push({ id: alias, label: alias, kind: 'peer' })
  }
  return list
})

function updateVisualizerFromTrace(entry) {
  const next = { ...nodeStates.value }
  if (entry.type === 'agent_start' && entry.agent) {
    next[entry.agent] = 'active'
  } else if (entry.type === 'website_action') {
    const match = entry.title?.match(/Website Action:\s(.+)$/)
    if (match) next[match[1]] = 'done'
  } else if (entry.type === 'peer_fetch') {
    for (const k of Object.keys(next)) {
      if (next[k] === 'waiting' || next[k] === 'active') {
        const isPeer = visualizerNodes.value.some((n) => n.id === k && n.kind === 'peer')
        if (isPeer) next[k] = entry.status === 200 ? 'done' : 'error'
      }
    }
  } else if (entry.type === 'policy_block' || entry.type === 'error') {
    if (entry.agent) next[entry.agent] = 'error'
  }
  nodeStates.value = next
}

const quickPrompts = computed(() => {
  if (targetSuite.value === 'builtin') {
    return [
      'Audit konfigurasi workspace saya sekarang dan laporkan error-nya.',
      'Audit workspace ini lalu perbaiki (auto-fix) semua error MVP 0.3!'
    ]
  }
  const hasPeers = (props.validation.topology?.peerLinks || []).length > 0
  if (hasPeers) {
    return [
      'Rencanakan perjalanan di Aceh dan verifikasi manifest lewat peer agent lintas situs.',
      'Rekomendasikan spot lokal dan simpan itinerary.'
    ]
  }
  return [
    'Audit workspace yang sedang terbuka dan jelaskan skor kepatuhannya.',
    'Perbaiki otomatis error konfigurasi yang ditemukan.'
  ]
})

async function sendPrompt(customText = null) {
  const text = (customText ?? promptInput.value).trim()
  if (!text || isRunning.value) return
  if (!customText) promptInput.value = ''

  chatMessages.value.push({ id: `u_${Date.now()}`, role: 'user', text })

  if (provider.value !== 'simulator' && !apiKey.value.trim()) {
    chatMessages.value.push({
      id: `err_${Date.now()}`,
      role: 'error',
      text: `Provider "${provider.value}" memerlukan API key BYOK. Masukkan key di bar atas atau pilih "Offline Simulator (No Key)".`
    })
    return
  }

  nodeStates.value = {}
  isRunning.value = true
  try {
    const bundle = activeBundle.value
    const reply = await runAgentNetwork({
      manifest: bundle.manifest,
      network: bundle.network,
      links: bundle.links,
      userPrompt: text,
      llmConfig: {
        provider: provider.value,
        apiKey: apiKey.value,
        model: model.value
      },
      approvedOrigins: sessionApprovedOrigins.value,
      onTrace: (entry) => {
        traceLogs.value.push(entry)
        updateVisualizerFromTrace(entry)
      },
      onRequestConsent: requestVisitorConsent,
      websiteActionHandlers: {
        website_inspect_current_workspace: async () => {
          const v = props.validation
          return JSON.stringify({
            score: v.score,
            status: v.status,
            errors: v.checks.filter((c) => c.severity === 'error').map((c) => `${c.code}: ${c.message}`),
            warnings: v.checks.filter((c) => c.severity === 'warn').map((c) => `${c.code}: ${c.message}`),
            topology: {
              frontMan: v.topology.frontMan,
              agents: v.topology.agents.map((a) => a.name),
              peerLinks: v.topology.peerLinks
            }
          })
        },
        website_apply_json_patch: async () => {
          emit('trigger-auto-fix')
          return JSON.stringify({
            ok: true,
            message: 'Workspace patched automatically to MVP Profile 0.3 compliance.'
          })
        }
      }
    })

    // Mark active nodes as done on clean completion
    const finished = { ...nodeStates.value }
    for (const k of Object.keys(finished)) {
      if (finished[k] === 'active') finished[k] = 'done'
    }
    nodeStates.value = finished

    chatMessages.value.push({
      id: `a_${Date.now()}`,
      role: 'assistant',
      agent: bundle.manifest?.networks?.[0]?.front_man || 'agent',
      text: reply
    })
  } catch (err) {
    traceLogs.value.push({
      id: `err_${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('id-ID', { hour12: false }),
      type: 'error',
      agent: 'runtime',
      title: 'Runtime Exception',
      detail: err.message
    })
    chatMessages.value.push({ id: `e_${Date.now()}`, role: 'error', text: err.message })
  } finally {
    isRunning.value = false
  }
}

function clearSandbox() {
  chatMessages.value = chatMessages.value.slice(0, 1)
  traceLogs.value = []
  nodeStates.value = {}
  sessionApprovedOrigins.value = new Set()
}
</script>

<template>
  <div class="runtime-shell">
    <!-- Top BYOK & Target Selector Bar -->
    <div class="runtime-config-bar">
      <div class="cfg-group">
        <label class="cfg-label">Target Network</label>
        <select v-model="targetSuite" class="cfg-select">
          <option value="workspace">Active Workspace ({{ validation.parsed?.manifest?.networks?.[0]?.name || 'invalid' }})</option>
          <option value="builtin">Built-in Inspector Agent (Self-Hosted)</option>
        </select>
      </div>

      <div class="cfg-group">
        <label class="cfg-label">LLM Provider (BYOK)</label>
        <select v-model="provider" class="cfg-select">
          <option value="simulator">Offline Simulator (No Key)</option>
          <option value="gemini">Google Gemini (Direct BYOK)</option>
          <option value="openai">OpenAI (Direct BYOK)</option>
          <option value="openrouter">OpenRouter (Direct BYOK)</option>
        </select>
      </div>

      <div v-if="provider !== 'simulator'" class="cfg-group" style="min-width: 140px;">
        <label class="cfg-label">Model</label>
        <input v-model="model" class="cfg-input" placeholder="gemini-2.5-flash" />
      </div>

      <div v-if="provider !== 'simulator'" class="cfg-group" style="flex: 1; min-width: 160px;">
        <label class="cfg-label">Your API Key (Browser Tab Only)</label>
        <input v-model="apiKey" type="password" class="cfg-input" autocomplete="off" placeholder="Tempel API key Anda..." />
      </div>

      <div class="cfg-group" style="margin-left: auto; flex-direction: row; gap: 6px; align-self: flex-end;">
        <button class="btn btn-fix" @click="executeStressTest">Run Policy Stress Test</button>
        <button class="btn" @click="clearSandbox">Reset Log</button>
      </div>
    </div>

    <!-- Live Execution Visualizer Strip -->
    <div class="exec-viz-strip">
      <span class="exec-viz-lbl">LIVE FLOW</span>
      <div class="exec-viz-nodes">
        <span
          v-for="node in visualizerNodes"
          :key="node.id"
          class="viz-pill"
          :class="[node.kind, nodeStates[node.id] || 'idle']"
        >
          <i class="viz-dot"></i>
          {{ node.label }}
        </span>
      </div>
      <span class="badge" :class="sessionApprovedOrigins.size > 0 ? 'info' : 'pass'">
        Peers Approved: {{ sessionApprovedOrigins.size }}
      </span>
    </div>

    <!-- Collapsible Policy Stress Test Panel -->
    <div v-if="showStressDrawer && stressReport" class="stress-drawer">
      <div class="stress-head">
        <div>
          <strong>Automated Policy & Security Stress Test</strong>
          <span class="badge" :class="stressReport.allPassed ? 'pass' : 'error'" style="margin-left: 8px;">
            {{ stressReport.passedCount }}/{{ stressReport.totalCount }} PASSED ({{ stressReport.ranAt }})
          </span>
        </div>
        <button class="btn" @click="showStressDrawer = false">Tutup</button>
      </div>
      <div class="stress-grid">
        <div v-for="t in stressReport.results" :key="t.id" class="stress-item" :class="t.status">
          <div class="stress-item-top">
            <span class="stress-name">{{ t.name }}</span>
            <span class="badge" :class="t.status === 'pass' ? 'pass' : t.status === 'warn' ? 'warn' : 'error'">
              {{ t.status.toUpperCase() }}
            </span>
          </div>
          <div class="stress-detail">{{ t.detail }}</div>
        </div>
      </div>
    </div>

    <!-- Split Chat + Transparency Trace Log -->
    <div class="runtime-split">
      <div class="chat-col">
        <div class="chat-messages">
          <div v-for="msg in chatMessages" :key="msg.id" class="chat-bubble" :class="msg.role">
            <div v-if="msg.agent" class="bubble-meta">{{ msg.agent }}</div>
            <div class="bubble-text">{{ msg.text }}</div>
          </div>
          <div v-if="isRunning" class="chat-bubble system">Menjalankan agent loop di browser...</div>
        </div>

        <div class="quick-prompts">
          <button v-for="(qp, idx) in quickPrompts" :key="idx" class="qp-btn" :disabled="isRunning" @click="sendPrompt(qp)">
            {{ qp }}
          </button>
        </div>

        <form class="chat-input-bar" @submit.prevent="sendPrompt()">
          <input v-model="promptInput" class="chat-input" :disabled="isRunning" placeholder="Kirim instruksi ke front_man agen..." />
          <button type="submit" class="btn btn-primary" :disabled="isRunning || !promptInput.trim()">
            {{ isRunning ? 'Running...' : 'Run Agent' }}
          </button>
        </form>
      </div>

      <div class="trace-col">
        <div class="trace-header">
          <strong>Transparency Trace Log</strong>
          <span class="badge info">{{ traceLogs.length }} events</span>
        </div>

        <div class="trace-list">
          <div v-if="traceLogs.length === 0" class="trace-empty">
            Belum ada eksekusi. Kirim prompt atau klik salah satu tombol prompt cepat di kiri untuk melihat trace delegasi, tool call, dan origin yang dihubungi.
          </div>

          <div v-for="ev in traceLogs" :key="ev.id" class="trace-card" :class="ev.type">
            <div class="trace-top">
              <span class="trace-title">{{ ev.title }}</span>
              <span class="trace-time">{{ ev.timestamp }}</span>
            </div>
            <div class="trace-meta">
              <span v-if="ev.agent">agent: <b>{{ ev.agent }}</b></span>
              <span v-if="ev.origin">origin: <b>{{ ev.origin }}</b></span>
              <span v-if="ev.status">HTTP {{ ev.status }}</span>
              <span v-if="ev.latencyMs !== undefined">{{ ev.latencyMs }}ms</span>
            </div>
            <div v-if="ev.detail" class="trace-detail">{{ ev.detail }}</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Cross-Site Peer Consent Modal -->
    <div v-if="pendingConsent" class="modal-backdrop">
      <div class="consent-card">
        <div class="consent-badge-row">
          <span class="badge warn">CROSS-SITE PEER CONSENT REQUIRED</span>
          <span class="badge info">policy: {{ pendingConsent.peerMode }}</span>
        </div>

        <h3 class="consent-title">Izinkan agen menghubungi situs peer eksternal?</h3>
        <p class="consent-desc">
          Sesuai aturan keamanan Open Agentic Web, browser menghentikan panggilan lintas domain sampai pengunjung menyetujui origin dan payload berikut:
        </p>

        <div class="consent-meta-box">
          <div class="consent-row">
            <span>Caller Agent</span>
            <code>{{ pendingConsent.callerAgent }}</code>
          </div>
          <div class="consent-row">
            <span>Peer Alias</span>
            <code>{{ pendingConsent.alias }}</code>
          </div>
          <div class="consent-row">
            <span>Target Origin</span>
            <code style="color: #d8b4fe;">{{ pendingConsent.origin }}</code>
          </div>
          <div class="consent-row">
            <span>Manifest URL</span>
            <code style="word-break: break-all;">{{ pendingConsent.targetUrl }}</code>
          </div>
        </div>

        <label class="drawer-label" style="margin-top: 10px;">Payload yang akan dikirim</label>
        <pre class="consent-payload">{{ JSON.stringify(pendingConsent.payload, null, 2) }}</pre>

        <div class="consent-actions">
          <button class="btn btn-danger" @click="respondConsent(false, false)">Deny</button>
          <button class="btn" @click="respondConsent(true, true)">Allow Origin (Session)</button>
          <button class="btn btn-primary" @click="respondConsent(true, false)">Allow Once</button>
        </div>
      </div>
    </div>
  </div>
</template>