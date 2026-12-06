/**
 * 只认最新一次请求
 *
 * 翻页、换关键字时上一页的请求可能比新请求晚回来, 直接赋值会把新结果盖掉。
 * 用法:
 *   const latest = latestOnly()
 *   async function load() {
 *     const isLatest = latest()
 *     const resp = await api.xxx()
 *     if (!isLatest()) return
 *     ...
 *   }
 * @returns {() => () => boolean} 每次调用开始一次新请求, 返回「这次请求是否仍是最新」的判断函数
 */
export function latestOnly() {
  let seq = 0
  return () => {
    const id = ++seq
    return () => id === seq
  }
}
