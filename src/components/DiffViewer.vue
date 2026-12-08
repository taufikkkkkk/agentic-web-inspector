<script setup>
import { ref, computed } from 'vue'
import { computeLineDiff } from '../core/diff.js'

const props = defineProps({
  baseline: { type: Object, required: true },
  current: { type: Object, required: true }
})

const emit = defineEmits(['reset-baseline', 'commit-baseline'])

const activeDiffFile = ref('manifest')

const diffs = computed(() => ({
  manifest: computeLineDiff(props.baseline.manifestRaw, props.current.manifestRaw),
  network: computeLineDiff(props.baseline.networkRaw, props.current.networkRaw),
  links: computeLineDiff(props.baseline.linksRaw, props.current.linksRaw)
}))

const activeDiff = computed(() => diffs.value[activeDiffFile.value])
const totalChanges = computed(
  () =>
    diffs.value.manifest.added +
    diffs.value.manifest.removed +
    diffs.value.network.added +
    diffs.value.network.removed +
    diffs.value.links.added +
    diffs.value.links.removed
)
</script>

<template>
  <div class="diff-shell">
    <div class="diff-toolbar">
      <div class="diff-tabs">
        <button
          class="diff-file-btn"
          :class="{ active: activeDiffFile === 'manifest' }"
          @click="activeDiffFile = 'manifest'"
        >
          agent-manifest.json
          <span v-if="diffs.manifest.changed" class="diff-dot">+{{ diffs.manifest.added }}/-{{ diffs.manifest.removed }}</span>
        </button>
        <button
          class="diff-file-btn"
          :class="{ active: activeDiffFile === 'network' }"
          @click="activeDiffFile = 'network'"
        >
          .network.json
          <span v-if="diffs.network.changed" class="diff-dot">+{{ diffs.network.added }}/-{{ diffs.network.removed }}</span>
        </button>
        <button
          class="diff-file-btn"
          :class="{ active: activeDiffFile === 'links' }"
          @click="activeDiffFile = 'links'"
        >
          links.json
          <span v-if="diffs.links.changed" class="diff-dot">+{{ diffs.links.added }}/-{{ diffs.links.removed }}</span>
        </button>
      </div>

      <div class="diff-actions">
        <button class="btn" :disabled="totalChanges === 0" @click="emit('reset-baseline')">
          Revert Changes
        </button>
        <button class="btn" :disabled="totalChanges === 0" @click="emit('commit-baseline')">
          Accept as Baseline
        </button>
      </div>
    </div>

    <div class="diff-summary">
      <span v-if="totalChanges === 0" style="color: var(--pass);">
        Tidak ada perbedaan dari baseline. Semua file siap deploy.
      </span>
      <span v-else>
        Perubahan terdeteksi sebelum deploy:
        <strong style="color: var(--pass); margin-left: 6px;">+{{ activeDiff.added }} ditambah</strong>
        <strong style="color: var(--err); margin-left: 8px;">-{{ activeDiff.removed }} dihapus</strong>
      </span>
    </div>

    <div class="diff-code">
      <div
        v-for="(row, idx) in activeDiff.lines"
        :key="idx"
        class="diff-line"
        :class="row.type"
      >
        <span class="diff-ln">{{ row.oldLine ?? '' }}</span>
        <span class="diff-ln">{{ row.newLine ?? '' }}</span>
        <span class="diff-sign">{{ row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' ' }}</span>
        <span class="diff-text">{{ row.text }}</span>
      </div>
    </div>
  </div>
</template>