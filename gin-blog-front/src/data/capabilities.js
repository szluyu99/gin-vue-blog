/*
站点能力开关: 哪些功能依赖后端、当前构建有没有后端, 集中在这里声明。
组件只问「能不能评论 / 有没有 RSS」, 不直接判断环境变量,
以后加静态站只改这一个文件。

- remote: 正常部署, 全部能力可用
- mock:   演示站, 前端假数据能模拟交互, 但没有后端生成的 RSS / 站点地图
*/

/**
 * @param {Record<string, string | boolean | undefined>} env 一般传 import.meta.env
 */
export function resolveCapabilities(env = {}) {
  const mock = env.VITE_USE_MOCK === 'true'
  return Object.freeze({
    /** 数据源类型 */
    source: mock ? 'mock' : 'remote',
    /** 登录、注册、个人中心 */
    auth: true,
    /** 发表评论、留言 */
    comment: true,
    /** 点赞、收藏 */
    reaction: true,
    /** 站内通知 */
    notification: true,
    /** 后端按数据库生成的 rss.xml / sitemap.xml */
    feed: !mock,
  })
}

export const capabilities = resolveCapabilities(import.meta.env)
