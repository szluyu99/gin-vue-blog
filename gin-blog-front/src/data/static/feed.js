/*
静态站的 rss.xml / sitemap.xml / robots.txt, 由导出脚本在快照之后生成。
格式与后端 handle_seo.go 对齐 (最新 20 篇、atom:link rel=self、摘要为空时用标题),
区别只在链接: hash 路由是 <站点>#/article/1, history 路由是 <站点>article/1。

这里只能用相对路径 import, 不能用 @/ 别名和 import.meta.env: 构建脚本直接用 Node 跑。
*/
import { FILES } from './snapshot.js'

const RSS_LIMIT = 20

// 与后端 sitemap 的固定页面和优先级一致
const STATIC_PAGES = [
  ['/', '1.0'],
  ['/archives', '0.8'],
  ['/categories', '0.7'],
  ['/tags', '0.7'],
  ['/series', '0.6'],
  ['/talks', '0.6'],
  ['/links', '0.5'],
  ['/about', '0.5'],
  ['/message', '0.5'],
]

export function escapeXml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&apos;')
}

/** 站点地址统一成以 / 结尾, 拼 rss.xml 和路由地址都不会多或少斜杠 */
export function normalizeSiteUrl(siteUrl) {
  const url = new URL(siteUrl)
  url.hash = ''
  url.search = ''
  if (!url.pathname.endsWith('/')) {
    url.pathname += '/'
  }
  return url.toString()
}

function toRfc1123(date) {
  const d = new Date(date)
  return Number.isNaN(d.getTime()) ? '' : d.toUTCString()
}

function toIso(date) {
  const d = new Date(date)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString()
}

function tag(name, value) {
  return `<${name}>${escapeXml(value)}</${name}>\n`
}

/**
 * @param {Record<string, any>} files buildSnapshot 的结果
 * @param {string} siteUrl 站点完整地址, 例如 https://example.com/blog/
 * @param {{ routes?: 'hash' | 'history' }} [options] 路由形式, 决定链接怎么拼
 * @returns {Record<string, string>} 文件名 -> 内容, 写到站点根目录 (data/ 的上一级)
 */
export function buildFeeds(files, siteUrl, { routes = 'hash' } = {}) {
  const site = normalizeSiteUrl(siteUrl)
  // history 路由的地址是站点下的真实路径, 查询串 (专栏名) 也跟着拼进去
  const route = routes === 'history'
    // 路由都是站点内的绝对路径, 拼到站点地址后面, 不能拿根路径去替换
    ? path => new URL(path.replace(/^\//, ''), site).toString()
    : path => `${site}#${path}`
  const info = files[FILES.site] ?? {}
  const config = info.home?.blog_config ?? {}
  const siteName = config.website_name || 'Blog'
  const articles = [...(files[FILES.articles] ?? [])]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id)

  // RSS: 最新 20 篇; lastBuildDate 取最新一篇的更新时间, 内容不变时文件不变
  const latest = articles.slice(0, RSS_LIMIT)
  const lastBuild = latest
    .map(a => new Date(a.updated_at || a.created_at).getTime())
    .filter(Number.isFinite)
    .reduce((max, t) => Math.max(max, t), 0)
  let rss = '<?xml version="1.0" encoding="UTF-8"?>\n'
  rss += '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n<channel>\n'
  rss += `<atom:link href="${escapeXml(`${site}rss.xml`)}" rel="self" type="application/rss+xml" />\n`
  rss += tag('title', siteName)
  rss += tag('link', site)
  rss += tag('description', config.website_intro ?? '')
  rss += tag('language', 'zh-CN')
  if (lastBuild) {
    rss += tag('lastBuildDate', new Date(lastBuild).toUTCString())
  }
  for (const article of latest) {
    const link = route(`/article/${article.id}`)
    rss += '<item>\n'
    rss += tag('title', article.title)
    rss += tag('link', link)
    rss += `<guid isPermaLink="true">${escapeXml(link)}</guid>\n`
    // 有些文章没填摘要, 空 description 会让某些阅读器显示成空白卡片
    rss += tag('description', article.desc || article.title)
    if (article.category?.name) {
      rss += tag('category', article.category.name)
    }
    rss += tag('pubDate', toRfc1123(article.created_at))
    rss += '</item>\n'
  }
  rss += '</channel>\n</rss>\n'

  // sitemap: 固定页面 + 有文章的分类 / 标签 + 专栏 + 文章 + 说说
  const url = (loc, extra) => `  <url><loc>${escapeXml(loc)}</loc>${extra}</url>\n`
  let sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n'
  sitemap += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  for (const [path, priority] of STATIC_PAGES) {
    sitemap += url(route(path), `<priority>${priority}</priority>`)
  }
  for (const category of info.categories ?? []) {
    if (category.article_count > 0) {
      sitemap += url(route(`/categories/${category.id}`), '<priority>0.6</priority>')
    }
  }
  for (const t of info.tags ?? []) {
    if (t.article_count > 0) {
      sitemap += url(route(`/tags/${t.id}`), '<priority>0.5</priority>')
    }
  }
  for (const series of info.series ?? []) {
    sitemap += url(route(`/series?${new URLSearchParams({ name: series.name })}`), '<priority>0.5</priority>')
  }
  for (const article of articles) {
    const lastmod = toIso(article.updated_at || article.created_at)
    sitemap += url(route(`/article/${article.id}`), lastmod ? `<lastmod>${lastmod}</lastmod>` : '')
  }
  for (const talk of files[FILES.talks] ?? []) {
    const lastmod = toIso(talk.updated_at || talk.created_at)
    sitemap += url(route(`/talk/${talk.id}`), lastmod ? `<lastmod>${lastmod}</lastmod>` : '')
  }
  sitemap += '</urlset>\n'

  const robots = `User-agent: *\nAllow: /\n\nSitemap: ${site}sitemap.xml\n`

  return { 'rss.xml': rss, 'sitemap.xml': sitemap, 'robots.txt': robots }
}
