/*
部署后旧标签页点击菜单没反应

hash 化的 chunk 是带内容指纹的文件名, 每次发版都会变。旧标签页里还记着旧文件名,
点菜单时请求到 404, vue-router 报 "Failed to fetch dynamically imported module",
表现就是点了没反应, 只能手动刷新; 一年 immutable 缓存让旧标签页可以存留很久。

刷新一次就能拿到新的 index.html 和 chunk。用 sessionStorage 记时间, 10 秒内不
重复刷新: 万一刷新后仍然失败(比如服务器确实挂了), 不能变成无限刷新。
*/

const KEY = 'gvb_chunk_reload_at'

export function isChunkLoadError(err) {
  const msg = String(err?.message ?? err ?? '')
  // Chrome / Firefox / Safari 的动态 import 失败文案不同, 都要识别:
  // Firefox 是 "error loading dynamically imported module", 漏了它就回到「点了没反应」
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk .* failed/i.test(msg)
}

/**
 * @param {unknown} err 路由错误
 * @param {number} [now] 当前时间, 测试用
 * @param {() => void} [reload] 刷新动作, 测试用
 * @returns {boolean} 是否触发了刷新
 */
export function reloadOnChunkError(err, now = Date.now(), reload = () => window.location.reload()) {
  if (!isChunkLoadError(err)) {
    return false
  }
  const last = Number(sessionStorage.getItem(KEY) || 0)
  // last 为 0 说明还没刷过, 不能因为 now 很小(测试 / 时钟回拨)就当成刚刷过
  if (last > 0 && now - last < 10000) {
    return false
  }
  sessionStorage.setItem(KEY, String(now))
  reload()
  return true
}
