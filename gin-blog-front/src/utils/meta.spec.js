import { beforeEach, describe, expect, it } from 'vitest'
import { setPageMeta } from './meta'

function metaContent(attr, key) {
  return document.head.querySelector(`meta[${attr}="${key}"]`)?.getAttribute('content')
}

describe('setPageMeta', () => {
  beforeEach(() => {
    document.head.innerHTML = '<title>旧标题</title>'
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
