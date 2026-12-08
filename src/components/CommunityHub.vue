<script setup>
import { ref, computed } from 'vue'

const copiedKey = ref('')

const origin = computed(() =>
  typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
)

const publicFiles = computed(() => [
  {
    name: 'agent-manifest.json',
    url: `${origin.value}/agent-manifest.json`,
    role: 'Root discovery manifest (MVP Profile 0.3, BYOK router, peer_policy, website actions)'
  },
  {
    name: 'inspector_suite.network.json',
    url: `${origin.value}/inspector_suite.network.json`,
    role: 'Built-in multi-agent graph (inspector_concierge → manifest_auditor & config_fixer)'
  },
  {
    name: 'links.json',
    url: `${origin.value}/links.json`,
    role: 'Symbolic peer alias registry (version 1)'
  }
])

const peerSnippet = computed(() =>
  JSON.stringify(
    {
      allowed_peers: [origin.value],
      links_json_entry: {
        version: 1,
        networks: {
          your_network_name: {
            inspector_peer: `${origin.value}/agent-manifest.json`
          }
        }
      }
    },
    null,
    2
  )
)

const cliCommand = computed(
  () =>
    `# Validasi folder lokal sebelum deploy:\nnode community-helper/check-agent-web.mjs ./public\n\n# Validasi situs publik + cek header CORS:\nnode community-helper/check-agent-web.mjs ${origin.value}`
)

async function copyText(key, text) {
  try {
    await navigator.clipboard.writeText(text)
    copiedKey.value = key
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = ''
    }, 1800)
  } catch {
    // ignore clipboard restrictions
  }
}

function downloadHeadersTemplate() {
  const content = `/agent-manifest.json
  Access-Control-Allow-Origin: *
  Content-Type: application/json; charset=utf-8

/*.network.json
  Access-Control-Allow-Origin: *
  Content-Type: application/json; charset=utf-8

/links.json
  Access-Control-Allow-Origin: *
  Content-Type: application/json; charset=utf-8
`
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = '_headers'
  a.click()
  URL.revokeObjectURL(url)
}
</script>

<template>
  <div class="hub-shell">
    <div class="hub-grid">
      <div class="hub-card">
        <div class="hub-card-head">
          <div>
            <h3>1. Self-Hosted Public Protocol Files</h3>
            <p class="hub-sub">Situs ini sendiri mematuhi Open Agentic Web MVP 0.3 dan dapat diinspeksi atau dipanggil sebagai peer agent.</p>
          </div>
          <span class="badge pass">LIVE CORS</span>
        </div>

        <div class="endpoint-list">
          <div v-for="f in publicFiles" :key="f.name" class="endpoint-row">
            <div>
              <div class="endpoint-name">{{ f.name }}</div>
              <div class="endpoint-role">{{ f.role }}</div>
            </div>
            <div style="display:flex; gap:6px; align-items:center;">
              <a :href="f.url" target="_blank" rel="noopener" class="btn">Open JSON</a>
              <button class="btn" @click="copyText(f.name, f.url)">
                {{ copiedKey === f.name ? 'Copied!' : 'Copy URL' }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="hub-card">
        <div class="hub-card-head">
          <div>
            <h3>2. Connect Your Site to Inspector as a Peer</h3>
            <p class="hub-sub">Peserta lain dapat memanggil agen <code>inspector_concierge</code> milik situs ini lintas domain untuk mengaudit manifest mereka.</p>
          </div>
          <button class="btn btn-primary" @click="copyText('peer', peerSnippet)">
            {{ copiedKey === 'peer' ? 'Copied!' : 'Copy Snippet' }}
          </button>
        </div>
        <pre class="hub-code">{{ peerSnippet }}</pre>
      </div>

      <div class="hub-card">
        <div class="hub-card-head">
          <div>
            <h3>3. Community Helper CLI (Zero-Dependency)</h3>
            <p class="hub-sub">Skrip Node.js ringan di <code>community-helper/check-agent-web.mjs</code> untuk mengecek skema, kebocoran API key, dan header CORS di terminal/CI.</p>
          </div>
          <div style="display:flex; gap:6px;">
            <button class="btn" @click="downloadHeadersTemplate">Download _headers</button>
            <button class="btn btn-primary" @click="copyText('cli', cliCommand)">
              {{ copiedKey === 'cli' ? 'Copied!' : 'Copy Commands' }}
            </button>
          </div>
        </div>
        <pre class="hub-code">{{ cliCommand }}</pre>
      </div>

      <div class="hub-card">
        <div class="hub-card-head">
          <div>
            <h3>4. Pre-Deploy & Hackathon Judge Readiness</h3>
            <p class="hub-sub">Daftar cek cepat sebelum merekam video demo 2 menit dan mengirim submission.</p>
          </div>
          <span class="badge info">MVP 0.3</span>
        </div>
        <ul class="hub-checklist">
          <li><code>agent-manifest.json</code>, <code>.network.json</code>, dan <code>links.json</code> dapat diakses publik dengan header <code>Access-Control-Allow-Origin: *</code>.</li>
          <li>Runtime berjalan 100% di sisi browser dengan mode <strong>BYOK</strong> — tidak ada API key yang disimpan di repositori atau dikirim ke server pihak ketiga.</li>
          <li>Setiap panggilan lintas situs memunculkan <strong>Peer Consent Modal</strong> dan mencatat <strong>Origin + Status HTTP</strong> pada Transparency Trace Log.</li>
          <li>Preset siap klik (Valid, Broken Showcase, dan Cross-Site Peer) memungkinkan juri menguji semua fitur dalam hitungan detik.</li>
        </ul>
      </div>
    </div>
  </div>
</template>