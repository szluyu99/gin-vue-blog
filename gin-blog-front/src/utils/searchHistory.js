/*
搜索历史: 只存在当前浏览器里, 不上传。
最多保留 8 条, 同一个关键词再次搜索时挪到最前面而不是重复一条。
localStorage 在隐私模式下读会抛 SecurityError, 和桌宠一样读写都包一层。
*/
export const SEARCH_HISTORY_KEY = 'blog-search-history'
export const SEARCH_HISTORY_MAX = 8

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

function normalize(keyword) {
  return String(keyword ?? '').trim()
}

export function loadHistory() {
  try {
    const list = JSON.parse(readRaw(SEARCH_HISTORY_KEY) ?? '[]')
    if (!Array.isArray(list))
      return []
    return list.map(normalize).filter(Boolean).slice(0, SEARCH_HISTORY_MAX)
  }
  catch {
    return []
  }
}

// 纯函数: 返回加入后的新列表, 不写存储, 方便测试
export function pushHistory(list, keyword) {
  const word = normalize(keyword)
  if (!word)
    return list
  return [word, ...list.filter(item => item !== word)].slice(0, SEARCH_HISTORY_MAX)
}

export function addHistory(keyword) {
  const next = pushHistory(loadHistory(), keyword)
  writeRaw(SEARCH_HISTORY_KEY, JSON.stringify(next))
  return next
}

/** 删掉一条记录, 返回剩下的列表; 词不存在时原样返回 */
export function removeHistory(keyword) {
  const word = normalize(keyword)
  const next = loadHistory().filter(item => item !== word)
  writeRaw(SEARCH_HISTORY_KEY, JSON.stringify(next))
  return next
}

export function clearHistory() {
  try {
    localStorage.removeItem(SEARCH_HISTORY_KEY)
  }
  catch {}
}
