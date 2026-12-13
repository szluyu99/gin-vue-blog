/*
站点能力开关: 哪些功能依赖后端、当前构建有没有后端, 集中在这里声明。
组件只问「能不能评论 / 有没有 RSS」, 不直接判断环境变量。

- remote: 正常部署, 全部能力可用
- mock:   演示站, 前端假数据能模拟交互, 但没有后端生成的 RSS / 站点地图
- static: 纯静态站, 内容来自构建时导出的 JSON, 没有任何后端能力
*/

/**
 * @param {Record<string, string | boolean | undefined>} env 一般传 import.meta.env
 */
export function resolveCapabilities(env = {}) {
  const source = env.VITE_DATA_SOURCE === 'static'
    ? 'static'
    : env.VITE_USE_MOCK === 'true' ? 'mock' : 'remote'
  // mock 虽然没有真后端, 但前端假数据能把交互走通, 当作有后端
  const backend = source !== 'static'
  return Object.freeze({
    /** 数据源类型 */
    source,
    /** 有没有能处理交互的后端 */
    backend,
    /** 登录、注册、个人中心 */
    auth: backend,
    /** 发表评论、留言 */
    comment: backend,
    /** 点赞、收藏 */
    reaction: backend,
    /** 站内通知 */
    notification: backend,
    /** 后端按数据库生成的 rss.xml / sitemap.xml */
    feed: source === 'remote',
  })
}

export const capabilities = resolveCapabilities(import.meta.env)
