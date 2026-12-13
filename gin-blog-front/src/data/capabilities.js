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
    /**
     * 全站 RSS: 动态站由后端按数据库生成; 静态站由导出脚本生成,
     * 但 RSS 里的链接必须是绝对地址, 只有配置了 VITE_SITE_URL 才会导出
     */
    feed: source === 'remote' || (source === 'static' && !!env.VITE_SITE_URL),
    /** 分类 / 标签 / 专栏的范围订阅: 只有后端能按查询参数现生成 */
    scopedFeed: source === 'remote',
    /** 全站 RSS 地址: 后端由 nginx 在站点根输出; 静态站跟着部署目录走 */
    feedUrl: source === 'static' ? `${env.BASE_URL || '/'}rss.xml` : '/rss.xml',
    /** 阅读量 / 访问量会实时增长; 静态站的数字是导出那一刻的快照, 不展示 */
    liveStats: source !== 'static',
  })
}

export const capabilities = resolveCapabilities(import.meta.env)
