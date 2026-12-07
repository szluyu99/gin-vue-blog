/*
阅读位置记忆: 记每篇文章读到百分之几, 下次进来自动提示「继续阅读」。
只存整数百分比, 读完 (>= 95%) 或几乎没读 (< 8%) 都不记 —— 前者不需要提示,
后者多半是点进来又走了。和搜索历史一样, localStorage 被禁用时静默跳过。
*/
const KEY_PREFIX = 'blog-read-'
export const READ_MIN = 8
export const READ_MAX = 95

function readRaw(key) {
  try {
    return localStorage.getItem(key)
  }
  catch {
    return null
  }
}

function writeRaw(key, value) {
  try {
    localStorage.setItem(key, value)
  }
  catch {}
}

function keyOf(articleId) {
  return `${KEY_PREFIX}${articleId}`
}

// 只有落在 [8, 95) 之间的位置才值得提示
export function isResumable(percent) {
  return Number.isFinite(percent) && percent >= READ_MIN && percent < READ_MAX
}

export function savePosition(articleId, percent) {
  if (!articleId)
    return
  const value = Math.round(Number(percent) || 0)
  if (!isResumable(value)) {
    clearPosition(articleId)
    return
  }
  writeRaw(keyOf(articleId), String(value))
}

export function loadPosition(articleId) {
  if (!articleId)
    return null
  const raw = readRaw(keyOf(articleId))
  if (raw === null)
    return null
  const value = Number(raw)
  return isResumable(value) ? value : null
}

export function clearPosition(articleId) {
  if (!articleId)
    return
  try {
    localStorage.removeItem(keyOf(articleId))
  }
  catch {}
}
