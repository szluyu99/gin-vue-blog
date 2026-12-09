// 登录态升级到 HttpOnly cookie 之前, 前端把 token 存在 localStorage 里。
// 新版本虽然不再写 token, 但旧的键还在: 不主动清掉的话, 老的 token 会一直
// 留在磁盘上, 直到过期或被下一次登录覆盖。这里在启动时只保留白名单里的字段。

import { safeStorage } from './safe-storage'

/**
 * 清洗一个 persistedstate 键, 只留下白名单字段。
 * @param {string} key localStorage 键
 * @param {string[]} allowedKeys 允许保留的字段
 */
export function sanitizePersistedLogin(key, allowedKeys) {
  const raw = safeStorage.getItem(key)
  if (!raw) {
    return
  }
  try {
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      safeStorage.removeItem(key)
      return
    }
    const clean = {}
    for (const field of allowedKeys) {
      if (field in data) {
        clean[field] = data[field]
      }
    }
    safeStorage.setItem(key, JSON.stringify(clean))
  }
  catch {
    // 数据已经坏了, 留着也没用
    safeStorage.removeItem(key)
  }
}
