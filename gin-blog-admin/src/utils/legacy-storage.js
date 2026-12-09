// 登录态升级到 HttpOnly cookie 之前, 前台把 token、后台把 token 存在
// localStorage 里。新版本不再写这些字段, 但旧数据还在, 启动时按白名单清一遍。

import { getLocal, removeLocal, setLocal } from './local'
import { safeLocalStorage } from './safe-storage'

/**
 * 清洗一个 persistedstate 键, 只留下白名单字段。
 * @param {string} key localStorage 键
 * @param {string[]} allowedKeys 允许保留的字段
 */
export function sanitizePersistedLogin(key, allowedKeys) {
  const raw = safeLocalStorage.getItem(key)
  if (!raw) {
    return
  }
  try {
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      safeLocalStorage.removeItem(key)
      return
    }
    const clean = {}
    for (const field of allowedKeys) {
      if (field in data) {
        clean[field] = data[field]
      }
    }
    safeLocalStorage.setItem(key, JSON.stringify(clean))
  }
  catch {
    // 数据已经坏了, 留着也没用
    safeLocalStorage.removeItem(key)
  }
}

/**
 * 旧版后台「记住我」把明文密码也存进了 loginInfo, 启动时只保留用户名。
 * 登录页里也有一份同样的清理, 这里兜住「升级后一直没打开登录页」的用户。
 */
export function dropLegacyRememberedPassword() {
  const info = getLocal('loginInfo')
  if (!info || typeof info !== 'object' || !info.password) {
    return
  }
  if (info.username) {
    setLocal('loginInfo', { username: info.username })
  }
  else {
    removeLocal('loginInfo')
  }
}
