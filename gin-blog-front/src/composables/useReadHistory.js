import { ref } from 'vue'

import { safeStorage } from '@/utils/safe-storage'

/*
最近阅读: 文章打开后记一条, 只存在当前浏览器。

和「稍后读」不同, 这里不需要用户主动操作, 只是方便回头找刚读过的文章。
最多 40 篇, 同一篇再读会移到最前面; 不记录进度, 那个由单篇文章的
readingProgress 负责。
*/

const KEY = 'blog-read-history'
// 有人不想让浏览器记下自己看过什么, 给一个暂停开关; 已有记录不动
const ENABLED_KEY = 'blog-read-history-enabled'
const MARK_KEY = 'blog-mark-read'
const MAX_ITEMS = 40
const TITLE_MAX = 120
const COVER_MAX = 500

const items = ref([])
const recordingEnabled = ref(true)
// 列表里要不要标「已读」: 有人觉得标签和进度分散注意力, 可以整体关掉
const markReadEnabled = ref(true)
let loaded = false
let enabledLoaded = false
let markLoaded = false

function normalizeEntry(raw) {
  const id = Number(raw?.id)
  if (!Number.isFinite(id) || id <= 0) {
    return null
  }
  const title = String(raw?.title ?? '').trim().slice(0, TITLE_MAX)
  if (!title) {
    return null
  }
  const cover = String(raw?.cover ?? '').trim().slice(0, COVER_MAX)
  const at = Number(raw?.at)
  return { id, title, cover, at: Number.isFinite(at) ? at : 0 }
}

function load() {
  loaded = true
  const raw = safeStorage.getItem(KEY)
  if (!raw) {
    items.value = []
    return
  }
  let parsed = null
  try {
    parsed = JSON.parse(raw)
  }
  catch {
    parsed = null
  }
  const list = Array.isArray(parsed) ? parsed.map(normalizeEntry).filter(Boolean) : []
  const seen = new Set()
  items.value = list
    .sort((a, b) => b.at - a.at)
    .filter((item) => {
      if (seen.has(item.id)) {
        return false
      }
      seen.add(item.id)
      return true
    })
    .slice(0, MAX_ITEMS)
}

function ensureLoaded() {
  if (!loaded) {
    load()
  }
}

function ensureEnabledLoaded() {
  if (!enabledLoaded) {
    enabledLoaded = true
    recordingEnabled.value = safeStorage.getItem(ENABLED_KEY) !== 'false'
  }
}

/** 阅读历史是否在记录; 关掉后新打开的文章不再追加, 已有记录保留 */
export function isHistoryRecordingEnabled() {
  ensureEnabledLoaded()
  return recordingEnabled.value
}

/** 打开 / 暂停自动记录阅读历史, 选择存在本地 */
export function setHistoryRecordingEnabled(value) {
  ensureEnabledLoaded()
  recordingEnabled.value = !!value
  safeStorage.setItem(ENABLED_KEY, value ? 'true' : 'false')
  return recordingEnabled.value
}

export function readHistoryItems() {
  ensureLoaded()
  return items
}

function ensureMarkLoaded() {
  if (!markLoaded) {
    markLoaded = true
    markReadEnabled.value = safeStorage.getItem(MARK_KEY) !== 'off'
  }
}

/** 是否在列表里标出读过的文章; 关掉后 hasReadHistory 一律返回 false */
export function isReadMarkEnabled() {
  ensureMarkLoaded()
  return markReadEnabled.value
}

export function setReadMarkEnabled(value) {
  ensureMarkLoaded()
  markReadEnabled.value = !!value
  safeStorage.setItem(MARK_KEY, value ? 'on' : 'off')
  return markReadEnabled.value
}

/** 这篇文章在当前浏览器里读过没有, 列表卡片用来标「已读」 */
export function hasReadHistory(id) {
  ensureLoaded()
  if (!isReadMarkEnabled()) {
    return false
  }
  const target = Number(id)
  return Number.isFinite(target) && items.value.some(item => item.id === target)
}

/** 记录一次阅读; 同一篇再读只更新时间并移到最前 */
export function recordReadHistory(article) {
  ensureLoaded()
  // 暂停记录时什么都不写, 但返回 false 让调用方能区分「没记」
  if (!isHistoryRecordingEnabled()) {
    return false
  }
  const entry = normalizeEntry({
    id: article?.id,
    title: article?.title,
    cover: article?.img ?? article?.cover,
    at: Date.now(),
  })
  if (!entry) {
    return false
  }
  const index = items.value.findIndex(item => item.id === entry.id)
  if (index >= 0) {
    items.value.splice(index, 1)
  }
  items.value.unshift(entry)
  if (items.value.length > MAX_ITEMS) {
    items.value.length = MAX_ITEMS
  }
  safeStorage.setItem(KEY, JSON.stringify(items.value))
  return true
}

/** 删掉一条阅读记录 */
export function removeReadHistory(id) {
  ensureLoaded()
  const index = items.value.findIndex(item => item.id === Number(id))
  if (index < 0) {
    return false
  }
  items.value.splice(index, 1)
  safeStorage.setItem(KEY, JSON.stringify(items.value))
  return true
}

/** 从备份合并: 同一篇取较新的记录, 返回合并后的总数 */
export function mergeReadHistory(list) {
  ensureLoaded()
  const map = new Map(items.value.map(item => [item.id, item]))
  for (const raw of Array.isArray(list) ? list : []) {
    const entry = normalizeEntry(raw)
    if (!entry) {
      continue
    }
    const existing = map.get(entry.id)
    if (!existing || entry.at >= existing.at) {
      map.set(entry.id, entry)
    }
  }
  items.value = [...map.values()].sort((a, b) => b.at - a.at).slice(0, MAX_ITEMS)
  safeStorage.setItem(KEY, JSON.stringify(items.value))
  return items.value.length
}

/**
 * 清掉 N 天前的阅读记录, 返回删除条数。
 * 阅读历史只在本地, 攒久了会一直留着很久以前点开过的文章, 给一个定期打扫的入口。
 */
export function pruneReadHistory(days = 30, now = Date.now()) {
  ensureLoaded()
  const cutoff = now - days * 24 * 60 * 60 * 1000
  const before = items.value.length
  items.value = items.value.filter(item => item.at >= cutoff)
  const removed = before - items.value.length
  if (removed) {
    safeStorage.setItem(KEY, JSON.stringify(items.value))
  }
  return removed
}

export function clearReadHistory() {
  loaded = true
  items.value = []
  safeStorage.removeItem(KEY)
}
