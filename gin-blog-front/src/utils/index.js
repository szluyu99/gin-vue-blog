import { apiUrl } from './api-base'

// 图片占位图: 内联 SVG, 不走网络。
// 原来空地址返回 https://dummyimage.com/400x400 —— 外网图床挂掉时, 兜底图也跟着裂开
export const IMG_PLACEHOLDER = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="%23f3f4f6"/><circle cx="30" cy="30" r="7" fill="%23d1d5db"/><path d="M16 60l16-20 11 13 9-9 12 16z" fill="%23d1d5db"/></svg>'

/**
 * 图片加载失败时换成内联占位图, 不再显示浏览器自带的破图标。
 *
 * 头像、文章封面、友链 logo、正文里的外链图片都可能失效 (图床挂掉、文章从别处导入)。
 * 图片的 error 事件不冒泡, 所以在 document 上用捕获阶段统一监听; 正文是 v-html
 * 渲染的, 组件上挂不了 @error, 这样也能覆盖到。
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
    // 有 srcset 时浏览器不再看 src, 先把候选摘掉, 否则占位图不会生效
    img.removeAttribute('srcset')
    img.removeAttribute('sizes')
    img.src = IMG_PLACEHOLDER
    // 正文里换成占位图的图片不能再点开放大: 放大的只是一张占位图
    if (img.classList.contains('content-img-zoom')) {
      img.classList.remove('content-img-zoom')
      img.removeAttribute('tabindex')
      img.removeAttribute('role')
      img.removeAttribute('aria-label')
    }
  }
  target.addEventListener('error', onError, true)
  return () => target.removeEventListener('error', onError, true)
}

// 相对图片地址 => 可访问的图片路径, 用于本地文件上传
// - 如果包含 http 说明是 Web 图片资源, 原样返回
// - 否则是后端服务器上的图片, 返回根相对路径, 由 vite dev proxy / nginx 转发到后端
//   不能拼 VITE_BACKEND_URL: 那里写的是 localhost, 从别的机器访问页面时
//   localhost 指的是浏览器所在的机器, 图片必然裂开
/**
 * 前端 public 目录里随构建发布的静态资源地址 (默认头像、页面头图、空状态插图)。
 * 要拼上构建的 base: 部署在子路径 (GitHub Pages 的 /gin-vue-blog/、静态站的 /blog/) 时,
 * 写死 /images/... 会去站点根目录找, 必然 404
 * @param {string} path 相对 public 的路径, 如 images/404.svg
 */
export function publicAsset(path) {
  const base = import.meta.env.BASE_URL || '/'
  return `${base.replace(/\/+$/, '')}/${String(path).replace(/^\/+/, '')}`
}

/**
 * 将相对地址转换为可访问的图片路径
 * @param {string} imgUrl
 * @returns {string} 图片路径
 */
export function convertImgUrl(imgUrl) {
  if (!imgUrl) {
    return IMG_PLACEHOLDER
  }
  // 网络资源: 绝对地址和协议相对地址 (//cdn.example.com/...) 都原样返回
  if (/^(?:https?:)?\/\//i.test(imgUrl)) {
    return imgUrl
  }
  const path = imgUrl.replace(/^\/+/, '')
  // 前端自带的图片 (public/images, 如默认头像): 跟随构建的 base, 子路径部署时不去根目录找。
  // 登录过的用户本地存着旧的 /images/... 默认头像, 也在这里一起纠正
  if (path.startsWith('images/')) {
    return publicAsset(path)
  }
  // 后端服务器资源: /public/uploaded/xxx.jpg
  return `/${path}`
}

/**
 * 图片的展示地址: 本地上传的图片走缩略图接口, 外链原样返回
 *
 * 文章卡片只有 200~400px 宽, 原图可能几 MB。只改写形如 /public/uploaded/xxx 的
 * 本地地址; 七牛云和外链本身有 CDN / 图片处理, 不动。
 * @param {string} imgUrl
 * @param {number} width 目标宽度
 */
export function imageUrl(imgUrl, width = 640) {
  const url = convertImgUrl(imgUrl)
  // 外链 (含协议相对地址) 保持原样: 它们有自己的 CDN / 图片处理。
  // 不先判断的话, 路径恰好以 /uploaded/ 结尾的外链也会被换成本站缩略图,
  // 站内没有同名文件时裂成占位图, 宽窄屏还会一个原图一个缩略图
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
 * 头像的展示地址: 本地上传的头像走缩略图
 *
 * 头像只显示 28~105px, 用户上传的原图却可能有几 MB。GIF 保留原图,
 * 缩略图会把动图压成第一帧。
 * @param {string} imgUrl
 * @param {number} width 160 够 40px 头像的 3 倍屏; 80px 以上的大头像传 320
 */
export function avatarUrl(imgUrl, width = 160) {
  if (/\.gif(?:[?#]|$)/i.test(imgUrl ?? '')) {
    return convertImgUrl(imgUrl)
  }
  return imageUrl(imgUrl, width)
}

/**
 * 整屏宽封面 (首页 / 页面横幅 / 文章头图) 的背景地址
 *
 * 手机上用 1280 宽的缩略图 (3 倍屏横向也够), 不用去下几 MB 的原图;
 * 桌面宽屏仍用原图, 免得放大发糊。外链和七牛云地址 imageUrl 会原样返回。
 * @param {string} imgUrl
 * @param {boolean} narrow 是否窄屏
 */
export function coverUrl(imgUrl, narrow) {
  return narrow ? imageUrl(imgUrl, 1280) : convertImgUrl(imgUrl)
}

/**
 * 去掉 Markdown 记号, 用于列表页展示纯文本摘要
 *
 * 以前的做法是 marked(md) 转成 HTML 再用正则剥标签, 为了这一个用途把整个
 * marked (gzip 12KB) 打进了首页 chunk, 这里用正则直接处理。
 * @param {string} md
 * @returns {string} 纯文本
 */
export function stripMarkdown(md) {
  if (!md) {
    return ''
  }

  return md
    .replace(/```[\s\S]*?```/g, ' ') // 代码块
    .replace(/`([^`]*)`/g, '$1') // 行内代码
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // 图片
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 链接: 只留文字
    .replace(/^\s{0,3}>+\s?/gm, '') // 引用
    .replace(/^\s{0,3}#{1,6}\s+/gm, '') // 标题
    .replace(/^\s{0,3}([-*+]|\d+\.)\s+/gm, '') // 列表
    .replace(/^\s{0,3}([-*_]\s?){3,}$/gm, ' ') // 分隔线
    .replace(/(\*\*|__)(.*?)\1/g, '$2') // 加粗
    .replace(/(\*|_)(.*?)\1/g, '$2') // 斜体
    .replace(/~~(.*?)~~/g, '$1') // 删除线
    .replace(/<[^>]+>/g, '') // 内联 HTML
    .replace(/\s+/g, ' ') // 折叠空白
    .trim()
}

/**
 * 兜底文案: 一言接口不通时随机取一句, 而不是每次都显示同一句
 */
export const FALLBACK_SENTENCES = [
  '宠辱不惊，看庭前花开花落；去留无意，望天上云卷云舒。',
  '书山有路勤为径，学海无涯苦作舟。',
  '纸上得来终觉浅，绝知此事要躬行。',
  '不积跬步，无以至千里；不积小流，无以成江海。',
  '路漫漫其修远兮，吾将上下而求索。',
  '业不可不勤，勤则百弊自去。',
  '博观而约取，厚积而薄发。',
]

export function getRandomSentence() {
  return FALLBACK_SENTENCES[Math.floor(Math.random() * FALLBACK_SENTENCES.length)]
}

/**
 * 取一句"一言", 接口不通时从内置文案里随机取一句
 *
 * 首页的 HomeBanner 和 TalkingCarousel 都要用, 以前各自 fetch 一次, 同一个接口请求了两遍;
 * 这里缓存 Promise, 一次页面加载只请求一次。这个接口在部分网络下不通, 所以内部吃掉异常。
 * 网络挂起时 fetch 自己可能一直不返回, 首页会停在空白的一言上; 3 秒后主动中止走兜底。
 * @returns {Promise<string>}
 */
const ONE_SENTENCE_TIMEOUT = 3000
let sentencePromise = null
export function getOneSentence() {
  if (!sentencePromise) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), ONE_SENTENCE_TIMEOUT)
    sentencePromise = fetch('https://v1.hitokoto.cn?c=i', { signal: controller.signal })
      .then(res => res.json())
      .then(data => data?.hitokoto || getRandomSentence())
      .catch(() => getRandomSentence())
      .finally(() => clearTimeout(timer))
  }
  return sentencePromise
}

// 分类 / 标签文章列表的地址: 名称放在 query 里, 列表页首屏就能显示标题。
// 名称是用户起的, 直接拼字符串的话「C#」「R&B」会被当成 hash / 另一个参数,
// 所以统一走 encodeURIComponent; id 也编码, 免得以后换成 slug 时漏掉。
function taxonomyArticlesPath(segment, item) {
  const base = `/${segment}/${encodeURIComponent(item.id)}`
  const name = String(item?.name ?? '').trim()
  return name ? `${base}?name=${encodeURIComponent(name)}` : base
}

/** 分类文章列表地址, 例如 /categories/1?name=%E9%A1%B9%E7%9B%AE */
export function categoryArticlesPath(category) {
  return taxonomyArticlesPath('categories', category)
}

/** 标签文章列表地址, 例如 /tags/1?name=Go */
export function tagArticlesPath(tag) {
  return taxonomyArticlesPath('tags', tag)
}

/** 专栏页地址: 专栏名可能带斜杠 / 空格, 统一放 query */
export function seriesPagePath(name) {
  return `/series?name=${encodeURIComponent(name)}`
}

/**
 * 通知点进去的目标地址: 带上 comment 参数, 页面会自动定位并高亮那条评论
 *
 * 头部铃铛和通知页两处都要用, 放这里免得两边跳法不一致。
 * article_id 列里对说说通知存的是说说 id, 按 type 区分 (3/4 是说说), 不能一律当文章。
 * @param {{ type?: number, article_id?: number, comment_id?: number }} item
 * @returns {string|null} 没有关联主题时返回 null, 表示不跳转
 */
export function notificationTarget(item) {
  if (!item?.article_id) {
    return null
  }
  const base = item.type === 3 || item.type === 4
    ? `/talk/${item.article_id}`
    : `/article/${item.article_id}`
  return item.comment_id ? `${base}?comment=${item.comment_id}` : base
}

// 通知列表 / 下拉里的动作文案: 文章和说说的说法不一样
export function notificationActionText(type) {
  switch (type) {
    case 2: return '评论了你的文章'
    case 3: return '回复了你'
    case 4: return '评论了你的说说'
    default: return '回复了你'
  }
}

export * from './api-base'
export * from './http'
