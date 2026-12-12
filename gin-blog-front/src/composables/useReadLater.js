import { ref } from 'vue'

import { safeStorage } from '@/utils/safe-storage'

/*
稍后读: 只存在当前浏览器, 不登录也能用。

服务器端的「收藏」需要账号; 访客看到一篇长文想晚点看, 以前只能加书签。
这里存一份最小信息 (id / 标题 / 封面 / 时间), 列表页不再请求接口,
以后改成静态站也能直接工作。最多保留 60 篇, 超出丢最旧的。
*/

const KEY = 'blog-read-later'
const MAX_ITEMS = 60
const TITLE_MAX = 120
const COVER_MAX = 500

const items = ref([])
let loaded = false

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
  // 同 id 只留最新的一条; 按加入时间倒序, 坏数据也不会让列表顺序乱掉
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

function persist() {
  safeStorage.setItem(KEY, JSON.stringify(items.value))
}

export function readLaterItems() {
  ensureLoaded()
  return items
}

export function hasReadLater(id) {
  ensureLoaded()
  const target = Number(id)
  return items.value.some(item => item.id === target)
}

/** 加入 / 移出稍后读, 返回操作后是否在列表里 */
export function toggleReadLater(article) {
  ensureLoaded()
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
    persist()
    return false
  }
  items.value.unshift(entry)
  if (items.value.length > MAX_ITEMS) {
    items.value.length = MAX_ITEMS
  }
  persist()
  return true
}

export function removeReadLater(id) {
  ensureLoaded()
  const target = Number(id)
  const index = items.value.findIndex(item => item.id === target)
  if (index < 0) {
    return false
  }
  items.value.splice(index, 1)
  persist()
  return true
}

/** 从备份合并: 同一篇取较新的记录, 返回合并后的总数 */
export function mergeReadLater(list) {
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
  persist()
  return items.value.length
}

export function clearReadLater() {
  loaded = true
  items.value = []
  safeStorage.removeItem(KEY)
}
