/**
 * 省流量模式下是否跳过「非必需」的预取。
 *
 * 悬停预取、相册相邻原图这类请求只是让后续操作快一点, 不是当前页面必须的:
 * 用户开了省流量 (saveData) 或在 2G 网络时应该省掉, 别为了「可能用到的下一张」
 * 先花掉他的流量。不支持 Network Information API 的浏览器按正常处理。
 */
export function shouldSkipPrefetch() {
  if (typeof navigator === 'undefined') {
    return false
  }
  const connection = navigator.connection
  if (!connection) {
    return false
  }
  if (connection.saveData) {
    return true
  }
  return /^(?:slow-)?2g$/.test(connection.effectiveType ?? '')
}
