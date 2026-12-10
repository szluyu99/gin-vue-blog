/**
 * 后端接口地址: 跟随 VITE_BASE_API 配置
 *
 * NUpload 的 action、编辑器上传、文章导入 / 导出这些绕开 axios 的地方也要用
 * 同一个前缀, 否则把站点部署到非默认的 API 前缀 (或独立域名) 时只有它们会 404。
 *
 * 单独一个模块是为了让 error-report 能直接引它: error-report 被 utils/index
 * 再导出, 反过来再 import '@/utils' 会形成循环依赖, 模块初始化时 apiUrl 还没定义。
 * @param {string} path 接口路径, 带不带前导 / 都行
 * @returns {string} 带 API 前缀的完整地址
 */
export function apiUrl(path) {
  const base = (import.meta.env.VITE_BASE_API || '/api').replace(/\/+$/, '')
  return `${base}/${String(path).replace(/^\/+/, '')}`
}
