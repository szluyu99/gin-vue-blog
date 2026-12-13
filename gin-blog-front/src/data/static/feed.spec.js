import { describe, expect, it } from 'vitest'

import { buildFeeds, escapeXml, normalizeSiteUrl } from './feed'
import { FILES } from './snapshot'

function snapshot() {
  const articles = Array.from({ length: 25 }, (_, i) => ({
    id: i + 1,
    title: i === 24 ? 'Tom & Jerry <新>' : `第${i + 1}篇`,
    desc: i === 24 ? '' : `摘要${i + 1}`,
    created_at: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    updated_at: new Date(Date.UTC(2026, 1, i + 1)).toISOString(),
    category: { id: 1, name: '后端' },
  }))
  return {
    [FILES.site]: {
      home: { blog_config: { website_name: '我的博客', website_intro: '记录 & 分享' } },
      categories: [{ id: 1, name: '后端', article_count: 25 }, { id: 2, name: '空分类', article_count: 0 }],
      tags: [{ id: 7, name: 'Go', article_count: 3 }],
      series: [{ name: 'Go 进阶', count: 2 }],
    },
    [FILES.articles]: articles,
    [FILES.talks]: [{ id: 3, created_at: '2026-03-01T00:00:00Z' }],
  }
}

describe('静态站订阅与站点地图', () => {
  it('站点地址统一以 / 结尾, 去掉 hash 和查询参数', () => {
    expect(normalizeSiteUrl('https://example.com/blog')).toBe('https://example.com/blog/')
    expect(normalizeSiteUrl('https://example.com/blog/#/x?y=1')).toBe('https://example.com/blog/')
    expect(normalizeSiteUrl('https://example.com')).toBe('https://example.com/')
  })

  it('特殊字符全部转成 XML 实体', () => {
    expect(escapeXml('a & <b> "c" \'d\'')).toBe('a &amp; &lt;b&gt; &quot;c&quot; &apos;d&apos;')
  })

  // 和后端一致: 最新 20 篇, 链接按静态站的 hash 路由拼
  it('订阅只收最新 20 篇, 链接走 hash 路由并带 atom:link self', () => {
    const { 'rss.xml': rss } = buildFeeds(snapshot(), 'https://example.com/blog')
    expect(rss.match(/<item>/g)).toHaveLength(20)
    expect(rss).toContain('<atom:link href="https://example.com/blog/rss.xml" rel="self" type="application/rss+xml" />')
    expect(rss).toContain('<link>https://example.com/blog/#/article/25</link>')
    expect(rss).not.toContain('#/article/5</link>')
    // 最新一篇排第一
    expect(rss.indexOf('#/article/25')).toBeLessThan(rss.indexOf('#/article/24'))
    expect(rss).toContain('<title>我的博客</title>')
    expect(rss).toContain('<description>记录 &amp; 分享</description>')
  })

  // 标题里的 & 和 < 不转义会让整份 XML 解析失败, 阅读器直接报订阅源损坏
  // history 路由的站点用真实路径: 搜索引擎不认 # 后面的部分, 链接里不能再有 #
  it('history 路由下链接是真实路径, 查询串跟着拼', () => {
    const { 'rss.xml': rss, 'sitemap.xml': sitemap } = buildFeeds(snapshot(), 'https://example.com/blog', { routes: 'history' })
    expect(rss).toContain('<link>https://example.com/blog/article/25</link>')
    expect(rss).not.toContain('#/')
    expect(sitemap).toContain('<loc>https://example.com/blog/article/25</loc>')
    expect(sitemap).toContain('<loc>https://example.com/blog/series?name=Go+%E8%BF%9B%E9%98%B6</loc>')
  })

  it('标题转义, 摘要为空时用标题代替', () => {
    const { 'rss.xml': rss } = buildFeeds(snapshot(), 'https://example.com/')
    expect(rss).toContain('<title>Tom &amp; Jerry &lt;新&gt;</title>')
    expect(rss).toContain('<description>Tom &amp; Jerry &lt;新&gt;</description>')
    expect(rss).not.toContain('Tom & Jerry')
    expect(new DOMParser().parseFromString(rss, 'application/xml').querySelector('parsererror')).toBeNull()
  })

  it('lastBuildDate 取最新一篇的更新时间, 内容不变时文件不变', () => {
    const a = buildFeeds(snapshot(), 'https://example.com/')['rss.xml']
    const b = buildFeeds(snapshot(), 'https://example.com/')['rss.xml']
    expect(a).toBe(b)
    expect(a).toContain(`<lastBuildDate>${new Date(Date.UTC(2026, 1, 25)).toUTCString()}</lastBuildDate>`)
  })

  it('站点地图收录固定页面、有文章的分类与标签、专栏、文章和说说', () => {
    const { 'sitemap.xml': sitemap } = buildFeeds(snapshot(), 'https://example.com/blog/')
    expect(sitemap).toContain('<loc>https://example.com/blog/#/archives</loc><priority>0.8</priority>')
    expect(sitemap).toContain('#/categories/1</loc>')
    expect(sitemap).not.toContain('#/categories/2</loc>')
    expect(sitemap).toContain('#/tags/7</loc>')
    expect(sitemap).toContain('#/series?name=Go+%E8%BF%9B%E9%98%B6</loc>')
    expect(sitemap).toContain(`#/article/1</loc><lastmod>${new Date(Date.UTC(2026, 1, 1)).toISOString()}</lastmod>`)
    expect(sitemap).toContain('#/talk/3</loc>')
    expect(sitemap.match(/<url>/g)).toHaveLength(9 + 1 + 1 + 1 + 25 + 1)
    expect(new DOMParser().parseFromString(sitemap, 'application/xml').querySelector('parsererror')).toBeNull()
  })

  it('robots.txt 指向站点地图', () => {
    const { 'robots.txt': robots } = buildFeeds(snapshot(), 'https://example.com/blog')
    expect(robots).toContain('Sitemap: https://example.com/blog/sitemap.xml')
  })
})
