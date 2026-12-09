/*
localStorage / sessionStorage 的安全封装

浏览器禁用站点数据 (Chrome「阻止所有 Cookie 和网站数据」、sandbox iframe)
或配额写满时, 读写都会抛 SecurityError / QuotaExceededError。后台在
app.mount 之前就要清理旧登录态、创建持久化 store, 直接调用会让整个启动链
变成未处理的 rejection, 页面白屏。这里统一吞掉存储错误, 退回默认值 /
只影响本次会话。

注意: pinia-plugin-persistedstate 创建 store 时就会取 storage 对象
(取 window.localStorage 的 getter 也在插件的 try/catch 之外), 所以
persist 配置里必须显式传这里的包装对象, 不能沿用默认值。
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
        // 存不下就只影响下次打开的数据, 不能挡住页面渲染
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

export const safeLocalStorage = createSafeStorage(() => window.localStorage)
export const safeSessionStorage = createSafeStorage(() => window.sessionStorage)
