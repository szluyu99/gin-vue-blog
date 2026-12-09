import { imageUrl } from '@/utils'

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

/**
 * 让正文里的图片可以点开看大图, 必须在交给 v-html 之前做。
 *
 * 正文图片会被压缩到正文宽度, 图表、代码截图里的细节看不清。这里给可放大的图片
 * 补上 tabindex 和 role=button, 键盘也能聚焦后用回车/空格打开; 点击处理在各页面
 * 的正文容器上做事件委托, 见 ContentImageZoom。
 *
 * 本地上传的静态插图同时换成缩略图 srcset: 正文宽 800px 左右, 手机没必要下几 MB
 * 的原图; data-original 留着原图地址, 放大层打开时仍然看原图。
 * 外链图床和 GIF(缩略图只剩第一帧)不处理。
 *
 * 已经包在链接里的图片不做放大(作者的跳转意图不能被截走), 但仍会换成缩略图。
 *
 * @param {string} html 已消毒的正文 HTML
 * @returns {string} 标好可放大属性和缩略图地址的 HTML
 */
export function enhanceContentImagesInHtml(html) {
  if (!html || !html.includes('<img')) {
    return html ?? ''
  }
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  tpl.content.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src')
    if (!src) {
      return
    }
    applyContentThumbnail(img, src)
    applyFigureCaption(img)
    if (img.closest('a')) {
      return
    }
    img.classList.add('content-img-zoom')
    img.setAttribute('tabindex', '0')
    img.setAttribute('role', 'button')
    const alt = (img.getAttribute('alt') ?? '').trim()
    img.setAttribute('aria-label', alt ? `查看大图：${alt}` : '查看大图')
  })
  return tpl.innerHTML
}

/**
 * 把带 title 的独立图片包成 figure + figcaption
 *
 * Markdown 的 `![alt](src "说明")` 里 title 就是作者写的图注, 原来只有鼠标
 * 悬停的 tooltip 能看到, 触屏上完全看不到。只处理独占一段的图片: 行内小图标
 * 和同一段里还有文字的图片不动。
 */
function applyFigureCaption(img) {
  const caption = (img.getAttribute('title') ?? '').trim()
  if (!caption) {
    return
  }
  // 图片外面包了一层链接时, 把整条链接搬进 figure, 不然 a 里套 figure 不合法
  const block = img.parentElement?.tagName === 'A' ? img.parentElement : img
  const p = block.parentElement
  if (!p || p.tagName !== 'P' || p.children.length !== 1 || p.firstElementChild !== block) {
    return
  }
  if (p.textContent.trim()) {
    return
  }
  const figure = document.createElement('figure')
  figure.className = 'content-figure'
  const figcaption = document.createElement('figcaption')
  figcaption.textContent = caption
  figure.appendChild(block)
  figure.appendChild(figcaption)
  p.replaceWith(figure)
}

// 正文插图最多按这几档宽度取缩略图, 和后台缩略图接口的档位一致
const CONTENT_IMAGE_WIDTHS = [640, 960, 1280]

// 只处理上传目录里的图片: 外链、七牛云有自己的 CDN / 图片处理
const localUploadedImageRe = /\/uploaded\/[^/?#]+$/

// 外链 (含协议相对地址) 不能套站内缩略图: 路径恰好以 /uploaded/ 结尾时
// 以前的裸正则会误判, 把别人的图换成本站(多半不存在)的同名文件
function isLocalUploadedImage(src) {
  return !/^(?:[a-z][a-z\d+.-]*:)?\/\//i.test(src) && localUploadedImageRe.test(src)
}

function applyContentThumbnail(img, src) {
  if (!isLocalUploadedImage(src) || /\.gif(?:[?#]|$)/i.test(src) || img.dataset.original) {
    return
  }
  img.dataset.original = src
  // src 留给不支持 srcset 的环境, 同时也是放大层识别「这是一张可放大的图」的依据
  img.setAttribute('src', imageUrl(src, 1280))
  img.setAttribute('srcset', CONTENT_IMAGE_WIDTHS.map(width => `${imageUrl(src, width)} ${width}w`).join(', '))
  img.setAttribute('sizes', '(min-width: 1024px) 800px, 100vw')
}

/**
 * 从事件目标找到可放大的正文图片, 找不到(或图片没有地址)时返回 null。
 * 换成占位图之后的图片不再可放大: 放大的只是一张占位图, 没有意义。
 * @param {EventTarget | null | undefined} target
 * @returns {HTMLImageElement | null} 可放大的图片, 不是目标或没有地址时返回 null
 */
export function findZoomableImage(target) {
  const img = target?.closest?.('img.content-img-zoom')
  if (!img || img.dataset.fallbackApplied || !(img.getAttribute('src') || img.currentSrc)) {
    return null
  }
  return img
}
