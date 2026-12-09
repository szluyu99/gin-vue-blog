/*
localStorage / sessionStorage 的安全封装

浏览器禁用站点数据 (Chrome「阻止所有 Cookie 和网站数据」、sandbox iframe)
或配额写满时, 读写都会抛 SecurityError / QuotaExceededError。主题、字号
这些偏好在 app.mount 之前就要读, 直接调用会让整个启动链变成未处理的
rejection, 页面白屏。这里统一吞掉存储错误, 退回默认值 / 只影响本次会话。
*/
function createSafeStorage(getStorage) {
  return {
    getItem(key) {
      try {
        return getStorage().getItem(key)
      }
      catch {
        return null
      }
    },
    setItem(key, value) {
      try {
        getStorage().setItem(key, value)
      }
      catch {
        // 存不下就只影响下次打开的偏好, 不能挡住页面渲染
      }
    },
    removeItem(key) {
      try {
        getStorage().removeItem(key)
      }
      catch {
        // 同上
      }
    },
  }
}

export const safeStorage = createSafeStorage(() => window.localStorage)
export const safeSessionStorage = createSafeStorage(() => window.sessionStorage)
