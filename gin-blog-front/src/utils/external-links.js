/*
正文里的外链: 统一在新窗口打开, 并带 noopener / noreferrer。

站内文章链接、目录锚点、相对地址保持原样; 只有真正离开本站的 http(s)
链接才加 target。作者在 markdown 里已经写了 target 的也覆盖掉,
免得 rel 没配好留下 window.opener 的入口。

opener 风险: target=_blank 打开的页面可以通过 window.opener 把原页面
导航到钓鱼站; noopener 切断这个引用, noreferrer 顺带不透露来源地址。
*/

/**
 * 给 root 里的站外链接补上 target / rel, 返回处理条数。
 * @param {ParentNode | null | undefined} root
 * @param {string} [origin] 当前站点 origin, 默认取 window.location.origin
 */
export function decorateExternalLinks(root, origin = window.location.origin) {
  if (!root?.querySelectorAll) {
    return 0
  }
  let base
  try {
    base = new URL(origin)
  }
  catch {
    return 0
  }

  let count = 0
  root.querySelectorAll('a[href]').forEach((link) => {
    const href = link.getAttribute('href')?.trim()
    if (!href) {
      return
    }
    let url
    try {
      url = new URL(href, base)
    }
    catch {
      return
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return
    }
    // 同一个站点的绝对地址仍然算站内, 不加 target
    if (url.origin === base.origin) {
      return
    }
    link.setAttribute('target', '_blank')
    const rel = new Set((link.getAttribute('rel') ?? '').split(/\s+/).filter(Boolean))
    rel.add('noopener')
    rel.add('noreferrer')
    link.setAttribute('rel', [...rel].join(' '))
    link.classList.add('external-link')
    count++
  })
  return count
}
