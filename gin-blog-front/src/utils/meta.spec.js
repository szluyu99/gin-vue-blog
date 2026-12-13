import { beforeEach, describe, expect, it } from 'vitest'
import { setFeedLink, setPageMeta, syncSiteFeedLink } from './meta'

function feedLink() {
  return document.head.querySelector('link[rel="alternate"][type="application/rss+xml"]')
}

function metaContent(attr, key) {
  return document.head.querySelector(`meta[${attr}="${key}"]`)?.getAttribute('content')
}

describe('setFeedLink', () => {
  beforeEach(() => {
    document.head.innerHTML = '<link rel="alternate" type="application/rss+xml" title="RSS" href="/rss.xml">'
  })

  // 分类 / 标签页把自动发现改成当前范围的订阅, 离开时改回全站
  it('改写订阅声明并在离开时恢复全站', () => {
    setFeedLink('/rss.xml?tag_id=7', '标签订阅')
    expect(feedLink()?.getAttribute('href')).toBe('/rss.xml?tag_id=7')
    expect(feedLink()?.getAttribute('title')).toBe('标签订阅')

    setFeedLink('/rss.xml')
    expect(feedLink()?.getAttribute('href')).toBe('/rss.xml')
  })

  it('页面里没有订阅声明时补一条', () => {
    document.head.innerHTML = ''
    setFeedLink('/rss.xml?category_id=3')

    expect(feedLink()?.getAttribute('href')).toBe('/rss.xml?category_id=3')
    expect(feedLink()?.getAttribute('title')).toBe('RSS')
  })
})

// index.html 里写死了 /rss.xml: 没有 RSS 的构建要删掉, 静态站要指向部署目录下的文件
describe('syncSiteFeedLink', () => {
  beforeEach(() => {
    document.head.innerHTML = '<link rel="alternate" type="application/rss+xml" title="RSS" href="/rss.xml">'
  })

  it('没有 RSS 时删掉订阅声明, 阅读器不会自动发现一个 404', () => {
    syncSiteFeedLink({ feed: false, feedUrl: '/rss.xml' })
    expect(feedLink()).toBeNull()
  })

  it('静态站的订阅指向部署目录', () => {
    syncSiteFeedLink({ feed: true, feedUrl: '/blog/rss.xml' })
    expect(feedLink()?.getAttribute('href')).toBe('/blog/rss.xml')
    expect(feedLink()?.getAttribute('title')).toBe('RSS')
  })

  it('正常部署保持原样', () => {
    syncSiteFeedLink({ feed: true, feedUrl: '/rss.xml' })
    expect(feedLink()?.getAttribute('href')).toBe('/rss.xml')
  })
})

describe('setPageMeta', () => {
  beforeEach(() => {
    document.head.innerHTML = '<title>旧标题</title>'
  })

  // 分享卡片和部分阅读器会展示文章所属分类与标签
  it('写入文章分类与多个标签, 换页时清掉', () => {
    setPageMeta({ title: '文章', type: 'article', section: '后端', articleTags: ['Go', '并发'] })

    expect(metaContent('property', 'article:section')).toBe('后端')
    const tags = () => [...document.head.querySelectorAll('meta[property="article:tag"]')].map(el => el.getAttribute('content'))
    expect(tags()).toEqual(['Go', '并发'])

    setPageMeta({ title: '另一篇' })
    expect(metaContent('property', 'article:section')).toBeUndefined()
    expect(tags()).toEqual([])
  })

  it('设置标题、描述与 og 标签', () => {
    setPageMeta({
      title: '文章标题',
      description: '文章简介',
      image: 'https://cdn.example.com/a.png',
      keywords: 'Go,Vue',
      type: 'article',
      publishedTime: '2026-09-01T00:00:00Z',
      modifiedTime: '2026-09-02T00:00:00Z',
    })

    expect(document.title).toBe('文章标题')
    expect(metaContent('name', 'description')).toBe('文章简介')
    expect(metaContent('name', 'keywords')).toBe('Go,Vue')
    expect(metaContent('property', 'og:title')).toBe('文章标题')
    expect(metaContent('property', 'og:description')).toBe('文章简介')
    expect(metaContent('property', 'og:image')).toBe('https://cdn.example.com/a.png')
    expect(metaContent('property', 'og:image:alt')).toBe('文章标题')
    expect(metaContent('property', 'og:locale')).toBe('zh_CN')
    expect(metaContent('property', 'article:published_time')).toBe('2026-09-01T00:00:00Z')
    expect(metaContent('property', 'article:modified_time')).toBe('2026-09-02T00:00:00Z')
    expect(metaContent('name', 'twitter:card')).toBe('summary_large_image')
    expect(metaContent('name', 'twitter:title')).toBe('文章标题')
    expect(metaContent('name', 'twitter:description')).toBe('文章简介')
    expect(metaContent('name', 'twitter:image')).toBe('https://cdn.example.com/a.png')
    expect(metaContent('name', 'twitter:image:alt')).toBe('文章标题')
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href'))
      .toBe(window.location.origin + window.location.pathname)
  })

  // 查询串本身就是页面标识时 (专栏名), 调用方传入的 canonical 要原样保留
  it('支持调用方指定 canonical, 不再把查询串整个丢掉', () => {
    setPageMeta({ title: '专栏', canonical: '/series?name=Go%20%E8%BF%9B%E9%98%B6' })

    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href'))
      .toBe(`${window.location.origin}/series?name=Go%20%E8%BF%9B%E9%98%B6`)
  })

  it('没有描述/封面时移除对应标签, 不残留上一页的内容', () => {
    setPageMeta({
      title: '文章标题',
      description: '文章简介',
      image: 'https://cdn.example.com/a.png',
      keywords: 'Go',
      type: 'article',
      publishedTime: '2026-09-01T00:00:00Z',
    })
    setPageMeta({ title: '首页' })

    expect(document.title).toBe('首页')
    expect(metaContent('name', 'description')).toBeUndefined()
    expect(metaContent('name', 'keywords')).toBeUndefined()
    expect(metaContent('property', 'og:image')).toBeUndefined()
    expect(metaContent('property', 'og:image:alt')).toBeUndefined()
    expect(metaContent('property', 'article:published_time')).toBeUndefined()
    expect(metaContent('name', 'twitter:card')).toBe('summary')
  })

  // 结构化数据里有文章标题, 标题里出现 </script> 不能把脚本块提前结束
  it('写入 JSON-LD 并转义尖括号', () => {
    setPageMeta({
      title: '文章',
      structuredData: { '@type': 'BlogPosting', 'headline': '</script><script>alert(1)</script>' },
    })

    const el = document.getElementById('gvb-structured-data')
    expect(el.getAttribute('type')).toBe('application/ld+json')
    expect(el.textContent).not.toContain('</script>')
    expect(JSON.parse(el.textContent)).toEqual({
      '@type': 'BlogPosting',
      'headline': '</script><script>alert(1)</script>',
    })
  })

  it('切页时移除上一篇的结构化数据', () => {
    setPageMeta({ title: '文章', structuredData: { '@type': 'BlogPosting' } })
    setPageMeta({ title: '首页' })

    expect(document.getElementById('gvb-structured-data')).toBeNull()
  })

  // 搜索结果页传 noindex, 切到普通页面时要清掉, 否则全站都变成不收录
  it('robots 标签随页面切换写入和移除', () => {
    setPageMeta({ title: '搜索', robots: 'noindex,follow' })
    expect(metaContent('name', 'robots')).toBe('noindex,follow')

    setPageMeta({ title: '首页' })
    expect(metaContent('name', 'robots')).toBeUndefined()
  })
})
