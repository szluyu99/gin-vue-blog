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

// article:tag 允许重复出现, upsertMeta 只维护一份, 这里单独处理
function setArticleTags(tags) {
  document.head.querySelectorAll('meta[property="article:tag"]').forEach(el => el.remove())
  for (const tag of tags ?? []) {
    if (!tag) {
      continue
    }
    const el = document.createElement('meta')
    el.setAttribute('property', 'article:tag')
    el.setAttribute('content', tag)
    document.head.appendChild(el)
  }
}

/*
订阅源自动发现

index.html 里声明的是全站 RSS (由 nginx 直接输出)。分类 / 标签文章页展示的
是某个范围的文章, 这里把同一份声明改成对应范围的订阅地址, 浏览器扩展和
阅读器自动发现时拿到的是当前页面的订阅; 离开时改回全站。
*/
export function setFeedLink(href, title = 'RSS') {
  let el = document.head.querySelector('link[rel="alternate"][type="application/rss+xml"]')
  if (!el) {
    el = document.createElement('link')
    el.setAttribute('rel', 'alternate')
    el.setAttribute('type', 'application/rss+xml')
    document.head.appendChild(el)
  }
  el.setAttribute('href', href || '/rss.xml')
  el.setAttribute('title', title)
}

/**
 * 启动时按站点能力校正 index.html 里的全站订阅声明:
 * 没有 RSS 时 (演示站 / 未配置站点地址的静态站) 删掉, 免得阅读器自动发现一个 404;
 * 静态站的 RSS 跟着部署目录走, 不在站点根
 * @param {{ feed: boolean, feedUrl: string }} caps
 */
export function syncSiteFeedLink(caps) {
  const el = document.head.querySelector('link[rel="alternate"][type="application/rss+xml"]')
  if (!caps.feed) {
    el?.remove()
    return
  }
  if (caps.feedUrl !== '/rss.xml') {
    setFeedLink(caps.feedUrl, el?.getAttribute('title') || 'RSS')
  }
}

export function absoluteUrl(url) {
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

/*
结构化数据 (JSON-LD)
搜索引擎靠它把页面识别成「文章」而不是普通网页, 搜索结果里才可能带作者、发布时间。
纯 SPA 只能运行时插入 <script type="application/ld+json">, 路由切换时由 setPageMeta 清掉。
*/
function setStructuredData(data) {
  let el = document.getElementById('gvb-structured-data')
  if (!data) {
    el?.remove()
    return
  }
  if (!el) {
    el = document.createElement('script')
    el.type = 'application/ld+json'
    el.id = 'gvb-structured-data'
    document.head.appendChild(el)
  }
  // 正文里出现 </script> 会提前结束脚本块, 把 < 转义掉最省事
  el.textContent = JSON.stringify(data).replace(/</g, '\\u003c')
}

/**
 * @param {{title?: string, description?: string, image?: string, type?: string, keywords?: string,
 *   robots?: string, publishedTime?: string, modifiedTime?: string, section?: string, articleTags?: string[],
 *   canonical?: string, structuredData?: object | object[]}} meta
 */
export function setPageMeta({ title, description, image, type = 'website', keywords = '', robots = '', publishedTime = '', modifiedTime = '', section = '', articleTags = [], canonical = '', structuredData = null } = {}) {
  if (title) {
    document.title = title
  }

  const url = window.location.href
  const cover = absoluteUrl(image)

  upsertMeta('name', 'description', description)
  upsertMeta('name', 'keywords', keywords)
  // 搜索结果页这类不该被收录的页面传 noindex, 翻到普通页面时这里会自动移除
  upsertMeta('name', 'robots', robots)
  upsertMeta('property', 'og:site_name', import.meta.env.VITE_APP_TITLE)
  upsertMeta('property', 'og:title', title)
  upsertMeta('property', 'og:description', description)
  upsertMeta('property', 'og:url', url)
  upsertMeta('property', 'og:type', type)
  upsertMeta('property', 'og:image', cover)
  // 分享卡片的图片说明: 读屏和部分平台会展示, 没有封面时一并移除
  upsertMeta('property', 'og:image:alt', cover ? (title ?? '') : '')
  upsertMeta('property', 'og:locale', 'zh_CN')
  upsertMeta('name', 'twitter:card', cover ? 'summary_large_image' : 'summary')
  upsertMeta('name', 'twitter:title', title)
  upsertMeta('name', 'twitter:description', description)
  upsertMeta('name', 'twitter:image', cover)
  upsertMeta('name', 'twitter:image:alt', cover ? (title ?? '') : '')
  // 文章的发布时间/更新时间: 分享卡片和搜索结果里能显示出时效
  upsertMeta('property', 'article:published_time', publishedTime)
  upsertMeta('property', 'article:modified_time', modifiedTime)
  // 所属分类与标签: article:tag 可以重复出现, 每次先清掉上一篇留下的
  upsertMeta('property', 'article:section', section)
  setArticleTags(articleTags)
  // 规范化链接: 默认去掉查询串和 hash, 避免 ?from=xxx 这类参数被当成不同页面收录;
  // 查询串本身就是页面标识时 (如 /series?name=) 由调用方传入完整的 canonical
  upsertLink('canonical', canonical ? absoluteUrl(canonical) : window.location.origin + window.location.pathname)
  // 每页最多一份结构化数据; 没有传就清掉上一篇留下的
  setStructuredData(structuredData)
}
