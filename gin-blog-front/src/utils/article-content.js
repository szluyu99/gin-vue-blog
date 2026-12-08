/**
 * 正文图片懒加载
 *
 * 文章正文是 v-html 渲染出来的, 里面有多少图、多大都由作者决定。
 * 浏览器默认会立刻加载所有 <img>, 长文里的图会把带宽和 LCP 都拖垮。
 * 这里在渲染后统一补上 loading="lazy" 与 decoding="async";
 * 作者显式写了 loading 的图保持原样, 尊重作者的选择。
 *
 * @param {ParentNode | null} root 正文容器, 传 null 直接返回 0
 * @returns {number} 这次标记的图片数量
 */
export function lazyLoadImages(root) {
  if (!root) {
    return 0
  }

  let count = 0
  root.querySelectorAll('img').forEach((img) => {
    if (!img.hasAttribute('loading')) {
      img.setAttribute('loading', 'lazy')
      count++
    }
    if (!img.hasAttribute('decoding')) {
      img.setAttribute('decoding', 'async')
    }
  })
  return count
}

/**
 * 在 HTML 字符串里给图片补上 loading="lazy", 必须在交给 v-html 之前做。
 *
 * 以前是 v-html 渲染完、nextTick 之后再对 DOM 调 lazyLoadImages:
 * 元素一插进文档浏览器就开始下载, 这时再补 loading 已经晚了, 长文的图照样一次全下完。
 * <template> 里的内容是惰性的, 解析时不会发起任何请求。
 *
 * @param {string} html 已消毒的正文 HTML
 * @returns {string} 补好属性的 HTML
 */
export function lazyLoadImagesInHtml(html) {
  if (!html || !html.includes('<img')) {
    return html ?? ''
  }
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  lazyLoadImages(tpl.content)
  return tpl.innerHTML
}

/**
 * 给正文里的表格包一层可横向滚动的容器, 必须在交给 v-html 之前做。
 *
 * 表格宽度由列数和内容决定, 写一篇参数对照表就能比手机屏幕宽出两倍,
 * 把整页顶出横向滚动条 (表格本身没有 overflow, 只能滚整个页面)。
 * 包一层 overflow-x:auto 的 div 后只滚表格; tabindex 让键盘用户也能聚焦后
 * 用方向键横向滚动, 否则这块内容只能用鼠标拖。
 *
 * @param {string} html 已消毒的正文 HTML
 * @returns {string} 表格包好滚动容器的 HTML
 */
export function wrapWideTablesInHtml(html) {
  if (!html || !html.includes('<table')) {
    return html ?? ''
  }
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  tpl.content.querySelectorAll('table').forEach((table) => {
    // 调用方可能已经包过一遍, 不重复包
    if (table.parentElement?.classList.contains('table-scroll')) {
      return
    }
    const wrap = document.createElement('div')
    wrap.className = 'table-scroll'
    wrap.setAttribute('role', 'region')
    wrap.setAttribute('tabindex', '0')
    wrap.setAttribute('aria-label', '表格，可横向滚动')
    table.replaceWith(wrap)
    wrap.appendChild(table)
  })
  return tpl.innerHTML
}
