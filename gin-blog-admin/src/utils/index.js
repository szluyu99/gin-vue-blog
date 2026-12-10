import { Icon } from '@iconify/vue'
import dayjs from 'dayjs'
import { NIcon } from 'naive-ui'
import { h } from 'vue'

// thumbUrl 内部要用; export * 只做转发, 不会带来本地绑定
import { apiUrl } from './api-base'

export * from './api-base'
export * from './error-report'
export * from './http'
export * from './local'
export * from './naiveTool'

// 图片占位图: 内联 SVG, 不走网络
// 原来这里返回 https://dummyimage.com/400x400 —— 图片本身挂了之后, 兜底又依赖一次外网
export const IMG_PLACEHOLDER = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="%23f3f4f6"/><circle cx="30" cy="30" r="7" fill="%23d1d5db"/><path d="M16 60l16-20 11 13 9-9 12 16z" fill="%23d1d5db"/></svg>'

/**
 * 图片加载失败时换成内联占位图, 不再显示浏览器自带的破图标。
 *
 * 头像、上传预览、正文图片都可能失效 (文件被清理、图床挂掉)。图片的 error 事件
 * 不冒泡, 所以在 document 上用捕获阶段统一监听。
 *
 * @param {Document|HTMLElement} target 监听对象, 默认 document
 * @returns {() => void} 取消监听
 */
export function installImageFallback(target = document) {
  const onError = (event) => {
    const img = event.target
    // error 事件在捕获阶段也会收到脚本等其它元素, 只处理图片; 占位图本身加载失败时别再套娃
    if (!(img instanceof HTMLImageElement) || img.dataset.fallbackApplied) {
      return
    }
    img.dataset.fallbackApplied = '1'
    img.src = IMG_PLACEHOLDER
  }
  target.addEventListener('error', onError, true)
  return () => target.removeEventListener('error', onError, true)
}

// 相对图片地址 => 可访问的图片路径, 用于本地文件上传
// 如果包含 http 说明是 Web 图片资源, 原样返回
// 否则是后端服务器上的图片, 返回根相对路径, 由 vite dev proxy / nginx 转发到后端
// 不能拼 VITE_SERVER_URL: 那里写的是 localhost, 从别的机器访问页面时
// localhost 指的是浏览器所在的机器, 图片必然裂开
export function convertImgUrl(imgUrl) {
  if (!imgUrl) {
    return IMG_PLACEHOLDER
  }
  // 网络资源
  if (imgUrl.startsWith('http')) {
    return imgUrl
  }
  return `/${imgUrl.replace(/^\/+/, '')}`
}

/**
 * 列表里的缩略图地址: 相册 / 媒体库每格只有 140px 高, 没必要下载整张原图。
 *
 * 只改写形如 .../uploaded/<文件名> 的本地地址, 交给后端按宽度生成并缓存;
 * 七牛云和外链有自己的图片处理, 原样返回。后端缩略图生成失败会退回原图,
 * 不会让网格里出现裂图。
 * @param {string} imgUrl
 * @param {number} width 目标宽度, 后端会向上取整到固定档位
 */
export function thumbUrl(imgUrl, width = 480) {
  const url = convertImgUrl(imgUrl)
  if (/^(?:https?:)?\/\//i.test(url)) {
    return url
  }
  const match = /\/uploaded\/([^/?#]+)$/.exec(url)
  if (!match) {
    return url
  }
  return `${apiUrl('/thumb')}?name=${encodeURIComponent(match[1])}&w=${width}`
}

/**
 * 头像的展示地址: 表格里的头像只有 30~40px, 本地头像也走缩略图。
 * GIF 动图保留原图, 缩略图会压成第一帧。
 * @param {string} imgUrl
 * @param {number} width 目标宽度
 */
export function avatarUrl(imgUrl, width = 160) {
  if (/\.gif(?:[?#]|$)/i.test(imgUrl ?? '')) {
    return convertImgUrl(imgUrl)
  }
  return thumbUrl(imgUrl, width)
}

/**
 * 格式化时间
 *
 * 空值返回空串: 接口里的可空时间 (如从没登录过的 last_login_time) 是 null,
 * dayjs(null) 会得到 Invalid Date, 表格里直接显示 "Invalid Date"
 */
export function formatDate(date, format = 'YYYY-MM-DD') {
  if (date === null || date === undefined || date === '') {
    return ''
  }
  return dayjs(date).format(format)
}

/**
 * 使用 NIcon 渲染图标
 *
 * 图标默认是装饰性的 (菜单、面包屑旁边都有文字)。NIcon 默认带 role="img" 却没有
 * 可访问名称, 读屏会连念一串「图片」, 所以统一 aria-hidden;
 * 需要图标自己发声时传 `{ 'aria-hidden': false, 'aria-label': '...' }` 覆盖。
 */
export function renderIcon(icon, props = { size: 12 }) {
  return () => h(NIcon, { 'aria-hidden': true, ...props }, { default: () => h(Icon, { icon }) })
}

/**
 * 安全解析 JSON 字符串, 解析失败或非字符串时返回 fallback
 * 后端部分操作日志的 request_param 是空串, 上传接口被网关拦截时也可能返回 HTML
 */
export function parseJson(str, fallback = null) {
  if (typeof str !== 'string' || !str.trim()) {
    return fallback
  }
  try {
    return JSON.parse(str)
  }
  catch {
    return fallback
  }
}

/**
 * 格式化 JSON 字符串用于展示, 无法解析时原样返回, 不抛异常
 */
const PARSE_FAILED = Symbol('parseFailed')
export function formatJson(str) {
  const parsed = parseJson(str, PARSE_FAILED)
  return parsed === PARSE_FAILED ? (str ?? '') : JSON.stringify(parsed, null, 2)
}

// 下载二进制/文本内容: 创建临时链接触发浏览器下载, 用完释放 blob URL
export function downloadBlob(blob, fileName) {
  const aEle = document.createElement('a') // 创建下载链接
  aEle.download = fileName // 设置下载的名称
  aEle.style.display = 'none' // 隐藏的可下载链接
  aEle.href = URL.createObjectURL(blob)
  document.body.appendChild(aEle)
  aEle.click()
  document.body.removeChild(aEle)
  // 不释放的话大文件会一直占着内存, 直到页面关闭
  setTimeout(() => URL.revokeObjectURL(aEle.href), 0)
}

// 前端导出, 传入文件内容和文件名称
export function downloadFile(content, fileName) {
  downloadBlob(new Blob([content]), fileName)
}

// 后端把留言/评论存成了 HTML 实体, 纯文本列表里要还原后才能正常显示
export function decodeHtml(str) {
  if (!str) {
    return ''
  }
  const el = document.createElement('textarea')
  el.innerHTML = String(str)
  return el.value
}
