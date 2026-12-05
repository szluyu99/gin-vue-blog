/*
页面分享元信息

纯 SPA 以前只设 document.title, 分享到微信 / Twitter / 搜索引擎时没有摘要和封面。
这里在运行时维护 description 和 og:* 标签 —— 不引 SSR, 但至少分享卡片和搜索结果
里能看到文章标题与简介。

用法: 路由切换时先 setPageMeta({ title }) 清掉上一篇的描述, 详情数据回来后再补全。
*/

function upsertMeta(attr, key, content) {
  if (!content) {
    document.head.querySelector(`meta[${attr}="${key}"]`)?.remove()
    return
  }
  let el = document.head.querySelector(`meta[${attr}="${key}"]`)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

function upsertLink(rel, href) {
  let el = document.head.querySelector(`link[rel="${rel}"]`)
  if (!href) {
    el?.remove()
    return
  }
  if (!el) {
    el = document.createElement('link')
    el.setAttribute('rel', rel)
    document.head.appendChild(el)
  }
  el.setAttribute('href', href)
}

function absoluteUrl(url) {
  if (!url) {
    return ''
  }
  try {
    return new URL(url, window.location.origin).href
  }
  catch {
    return ''
  }
}

/**
 * @param {{title?: string, description?: string, image?: string, type?: string, keywords?: string,
 *   publishedTime?: string, modifiedTime?: string}} meta
 */
export function setPageMeta({ title, description, image, type = 'website', keywords = '', publishedTime = '', modifiedTime = '' } = {}) {
  if (title) {
    document.title = title
  }

  const url = window.location.href
  const cover = absoluteUrl(image)

  upsertMeta('name', 'description', description)
  upsertMeta('name', 'keywords', keywords)
  upsertMeta('property', 'og:site_name', import.meta.env.VITE_APP_TITLE)
  upsertMeta('property', 'og:title', title)
  upsertMeta('property', 'og:description', description)
  upsertMeta('property', 'og:url', url)
  upsertMeta('property', 'og:type', type)
  upsertMeta('property', 'og:image', cover)
  upsertMeta('name', 'twitter:card', cover ? 'summary_large_image' : 'summary')
  upsertMeta('name', 'twitter:title', title)
  upsertMeta('name', 'twitter:description', description)
  upsertMeta('name', 'twitter:image', cover)
  // 文章的发布时间/更新时间: 分享卡片和搜索结果里能显示出时效
  upsertMeta('property', 'article:published_time', publishedTime)
  upsertMeta('property', 'article:modified_time', modifiedTime)
  // 规范化链接: 去掉查询串和 hash, 避免 ?from=xxx 这类参数被当成不同页面收录
  upsertLink('canonical', window.location.origin + window.location.pathname)
}
