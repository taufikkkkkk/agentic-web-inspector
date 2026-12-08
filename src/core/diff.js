/**
 * Minimal LCS Line Diff for JSON Before-Deploy Inspection
 */
export function computeLineDiff(oldText, newText) {
  const oldLines = (oldText || '').split('\n')
  const newLines = (newText || '').split('\n')
  const n = oldLines.length
  const m = newLines.length

  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]
      }
    }
  }

  const result = []
  let i = 0
  let j = 0
  let oldNum = 1
  let newNum = 1

  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      result.push({ type: 'same', text: oldLines[i], oldLine: oldNum++, newLine: newNum++ })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'del', text: oldLines[i], oldLine: oldNum++, newLine: null })
      i++
    } else {
      result.push({ type: 'add', text: newLines[j], oldLine: null, newLine: newNum++ })
      j++
    }
  }
  while (i < n) {
    result.push({ type: 'del', text: oldLines[i++], oldLine: oldNum++, newLine: null })
  }
  while (j < m) {
    result.push({ type: 'add', text: newLines[j++], oldLine: null, newLine: newNum++ })
  }

  const added = result.filter((r) => r.type === 'add').length
  const removed = result.filter((r) => r.type === 'del').length
  return { lines: result, added, removed, changed: added > 0 || removed > 0 }
}