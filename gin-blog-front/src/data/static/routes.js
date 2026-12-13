/*
history 路由的静态产物: 每条前台路由都放一份 index.html,
直接访问 /article/1 这类地址时不需要服务器回退, 任何静态托管都能用。

只能用相对路径 import (构建脚本用 Node 直接跑)。
*/
import { FILES } from './snapshot.js'

// 不需要参数、每个静态站都有的页面; 与路由表和 sitemap 的固定页面一致
// 依赖后端的页面 (路由守卫会送回首页) 也给一份壳: 静态托管上直接打开是首页, 而不是服务器的 404
const FIXED_PATHS = [
  '/archives',
  '/categories',
  '/tags',
  '/series',
  '/talks',
  '/links',
  '/about',
  '/message',
  '/search',
  '/user',
  '/notifications',
  '/my/comments',
  '/my/likes',
  '/reset-password',
]

/**
 * 需要生成 index.html 的路由
 * @param {Record<string, any>} files buildSnapshot 的结果
 * @returns {string[]} 以 / 开头的路由, 根路由不列 (产物里本来就有)
 */
export function routePaths(files) {
  const info = files[FILES.site] ?? {}
  const paths = new Set(FIXED_PATHS)
  for (const article of files[FILES.articles] ?? []) {
    paths.add(`/article/${article.id}`)
  }
  // 没有文章的分类 / 标签页是空列表, 不生成也访问不到, 不进产物
  for (const category of info.categories ?? []) {
    if (category.article_count > 0) {
      paths.add(`/categories/${category.id}`)
    }
  }
  for (const tag of info.tags ?? []) {
    if (tag.article_count > 0) {
      paths.add(`/tags/${tag.id}`)
    }
  }
  for (const talk of files[FILES.talks] ?? []) {
    paths.add(`/talk/${talk.id}`)
  }
  return [...paths].sort()
}
