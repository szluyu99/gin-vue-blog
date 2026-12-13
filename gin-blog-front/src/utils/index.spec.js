import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiUrl, avatarUrl, categoryArticlesPath, convertImgUrl, coverUrl, imageUrl, IMG_PLACEHOLDER, notificationActionText, notificationTarget, publicAsset, stripMarkdown, tagArticlesPath } from '@/utils'
import { hasMath } from '@/utils/mathjax'

describe('convertImgUrl', () => {
  it('没有图片时返回内联占位图', () => {
    // 原来指向 dummyimage.com, 外网图床挂掉时兜底图也跟着裂
    expect(convertImgUrl('')).toBe(IMG_PLACEHOLDER)
    expect(convertImgUrl(null)).toBe(IMG_PLACEHOLDER)
    expect(convertImgUrl(undefined)).toBe(IMG_PLACEHOLDER)
    expect(IMG_PLACEHOLDER.startsWith('data:image/svg+xml')).toBe(true)
  })

  it('网络图片原样返回', () => {
    expect(convertImgUrl('http://a.com/1.png')).toBe('http://a.com/1.png')
    expect(convertImgUrl('https://a.com/1.png')).toBe('https://a.com/1.png')
  })

  it('相对路径拼接后端地址', () => {
    // 返回根相对路径, 由 dev proxy / nginx 转发, 不拼 VITE_BACKEND_URL:
    // 拼上 localhost 后从别的机器访问页面时图片会裂
    expect(convertImgUrl('public/uploaded/a.png')).toBe('/public/uploaded/a.png')
    expect(convertImgUrl('/public/uploaded/a.png')).toBe('/public/uploaded/a.png')
  })
})

// 子路径部署 (GitHub Pages 的 /gin-vue-blog/、静态站的 /blog/): 前端自带的图片要拼上构建的 base,
// 写死 /images/... 会去站点根目录找, 默认头像、页面头图全部 404
describe('前端自带资源跟随构建的 base', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('publicAsset 拼上 base, 根目录部署时不变', () => {
    expect(publicAsset('images/404.svg')).toBe('/images/404.svg')
    vi.stubEnv('BASE_URL', '/blog/')
    expect(publicAsset('images/404.svg')).toBe('/blog/images/404.svg')
    expect(publicAsset('/images/404.svg')).toBe('/blog/images/404.svg')
  })

  it('默认头像这类 /images/ 地址跟随 base, 后端上传的图片仍走站点根', () => {
    vi.stubEnv('BASE_URL', '/blog/')
    expect(convertImgUrl('/images/config/user_avatar.webp')).toBe('/blog/images/config/user_avatar.webp')
    expect(avatarUrl('/images/config/user_avatar.webp')).toBe('/blog/images/config/user_avatar.webp')
    // 上传文件由 nginx 转发给后端, 不在前端的 base 下
    expect(convertImgUrl('public/uploaded/a.png')).toBe('/public/uploaded/a.png')
    expect(convertImgUrl('https://a.com/images/x.png')).toBe('https://a.com/images/x.png')
  })
})

describe('apiUrl', () => {
  afterEach(() => vi.unstubAllEnvs())

  // 上传 / 缩略图 / 错误上报这些绕开 axios 的地址也要跟随 VITE_API,
  // 否则部署到非默认前缀时只有它们 404
  it('跟随 VITE_API 配置, 拼接时不会出现双斜杠', () => {
    expect(apiUrl('/thumb')).toBe('/api/thumb')
    vi.stubEnv('VITE_API', '/blog/api/')
    expect(apiUrl('thumb')).toBe('/blog/api/thumb')
    expect(apiUrl('/front/upload')).toBe('/blog/api/front/upload')
  })
})

describe('avatarUrl', () => {
  it('本地上传的头像走 160 宽缩略图, 大头像可指定宽度', () => {
    expect(avatarUrl('/public/uploaded/me.jpg')).toBe('/api/thumb?name=me.jpg&w=160')
    expect(avatarUrl('public/uploaded/me.png', 320)).toBe('/api/thumb?name=me.png&w=320')
  })

  it('gIF 保留原图, 缩略图会把动图压成第一帧', () => {
    expect(avatarUrl('/public/uploaded/cat.GIF')).toBe('/public/uploaded/cat.GIF')
  })

  it('外链和空值与 convertImgUrl 一致', () => {
    expect(avatarUrl('https://q1.qlogo.cn/a.jpg')).toBe('https://q1.qlogo.cn/a.jpg')
    expect(avatarUrl('')).toBe(convertImgUrl(''))
    expect(avatarUrl(undefined)).toBe(convertImgUrl(undefined))
  })
})

describe('imageUrl', () => {
  it('本地上传的图片走缩略图接口', () => {
    expect(imageUrl('public/uploaded/a.png', 640)).toBe('/api/thumb?name=a.png&w=640')
    expect(imageUrl('/public/uploaded/a b.png', 320)).toBe('/api/thumb?name=a%20b.png&w=320')
  })

  it('外链和占位图原样返回', () => {
    expect(imageUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png')
    expect(imageUrl('')).toBe(convertImgUrl(''))
  })

  // 回归: 外链路径恰好以 /uploaded/ 结尾时, 以前会被换成本站的 /api/thumb
  it('以 /uploaded/ 结尾的外链不走本地缩略图', () => {
    expect(imageUrl('https://cdn.example.com/uploaded/a.png', 640)).toBe('https://cdn.example.com/uploaded/a.png')
    expect(imageUrl('//cdn.example.com/uploaded/a.png', 640)).toBe('//cdn.example.com/uploaded/a.png')
  })
})

describe('coverUrl', () => {
  it('窄屏的本地封面用 1280 宽缩略图, 宽屏用原图', () => {
    expect(coverUrl('public/uploaded/a.jpg', true)).toBe('/api/thumb?name=a.jpg&w=1280')
    expect(coverUrl('public/uploaded/a.jpg', false)).toBe('/public/uploaded/a.jpg')
  })

  it('外链封面不改写', () => {
    expect(coverUrl('https://cdn.example.com/a.jpg', true)).toBe('https://cdn.example.com/a.jpg')
  })
})

describe('stripMarkdown', () => {
  it('空值返回空字符串', () => {
    expect(stripMarkdown('')).toBe('')
    expect(stripMarkdown(null)).toBe('')
    expect(stripMarkdown(undefined)).toBe('')
  })

  it('去掉标题、列表、引用记号', () => {
    expect(stripMarkdown('## 标题\n- 第一项\n- 第二项\n> 引用')).toBe('标题 第一项 第二项 引用')
    expect(stripMarkdown('1. 一\n2. 二')).toBe('一 二')
  })

  it('去掉代码块与分隔线, 保留行内代码内容', () => {
    expect(stripMarkdown('前\n```js\nconsole.log(1)\n```\n后')).toBe('前 后')
    expect(stripMarkdown('用 `pnpm dev` 启动')).toBe('用 pnpm dev 启动')
    expect(stripMarkdown('上\n\n---\n\n下')).toBe('上 下')
  })

  it('图片整体去掉, 链接只保留文字', () => {
    expect(stripMarkdown('![封面](/a.png) 正文')).toBe('正文')
    expect(stripMarkdown('见 [文档](https://a.com/doc)')).toBe('见 文档')
  })

  it('去掉强调记号和内联 HTML', () => {
    expect(stripMarkdown('**加粗** *斜体* ~~删除~~')).toBe('加粗 斜体 删除')
    expect(stripMarkdown('<div class="x">内容</div>')).toBe('内容')
  })

  it('折叠多余空白', () => {
    expect(stripMarkdown('  一段\n\n\n文字   ')).toBe('一段 文字')
  })
})

describe('hasMath', () => {
  it('没有公式时返回 false', () => {
    expect(hasMath('')).toBe(false)
    expect(hasMath(null)).toBe(false)
    expect(hasMath('价格是 $100')).toBe(false)
    expect(hasMath('普通正文')).toBe(false)
  })

  it('两个 $ 之间的普通文本会被当成公式', () => {
    // 与 MathJax 自身的行内分隔符配置一致, 最多多加载一次脚本, 不影响正文渲染
    expect(hasMath('价格是 $100 到 $200')).toBe(true)
  })

  it('识别行内与块级公式', () => {
    expect(hasMath('这里有 $a+b$ 公式')).toBe(true)
    expect(hasMath('$$\n\\sum_{i=1}^n i\n$$')).toBe(true)
    expect(hasMath('用 \\(x^2\\) 表示')).toBe(true)
    expect(hasMath('\\[ x^2 \\]')).toBe(true)
  })
})

describe('getOneSentence', () => {
  beforeEach(() => {
    // 模块内缓存了 Promise, 每个用例都重新加载一次模块
    vi.resetModules()
  })

  it('接口正常时返回接口给的句子', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ json: () => Promise.resolve({ hitokoto: '接口给的一句话' }) })
    const { getOneSentence } = await import('@/utils')

    await expect(getOneSentence()).resolves.toBe('接口给的一句话')
  })

  // 这个接口在部分网络下不通, 兜底要从内置文案里随机取, 而不是固定一句
  it('接口挂了从内置文案里取', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline'))
    const { getOneSentence, FALLBACK_SENTENCES } = await import('@/utils')

    expect(FALLBACK_SENTENCES).toContain(await getOneSentence())
  })

  it('接口返回空内容时也走兜底', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ json: () => Promise.resolve({}) })
    const { getOneSentence, FALLBACK_SENTENCES } = await import('@/utils')

    expect(FALLBACK_SENTENCES).toContain(await getOneSentence())
  })

  // 网络挂起时 fetch 可能一直不返回, 首页一言不能永远空白
  it('接口挂起时超时中止并走内置文案', async () => {
    vi.useFakeTimers()
    try {
      globalThis.fetch = vi.fn((url, options) => new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')))
      }))
      const { getOneSentence, FALLBACK_SENTENCES } = await import('@/utils')

      const pending = getOneSentence()
      await vi.advanceTimersByTimeAsync(3100)

      expect(FALLBACK_SENTENCES).toContain(await pending)
      expect(globalThis.fetch.mock.calls[0][1].signal.aborted).toBe(true)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('一次页面加载只请求一次', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ json: () => Promise.resolve({ hitokoto: '只请求一次' }) })
    globalThis.fetch = fetchSpy
    const { getOneSentence } = await import('@/utils')

    await Promise.all([getOneSentence(), getOneSentence(), getOneSentence()])

    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('随机文案始终来自内置列表', async () => {
    const { getRandomSentence, FALLBACK_SENTENCES } = await import('@/utils')

    for (let i = 0; i < 20; i++) {
      expect(FALLBACK_SENTENCES).toContain(getRandomSentence())
    }
  })
})

describe('分类 / 标签文章列表地址', () => {
  it('名称里的 # 和 & 会被编码, 不会被当成 hash 或另一个参数', () => {
    expect(categoryArticlesPath({ id: 3, name: 'C#' })).toBe('/categories/3?name=C%23')
    expect(tagArticlesPath({ id: 4, name: 'R&B' })).toBe('/tags/4?name=R%26B')
  })

  it('中文名称同样编码, 站内路由读出来是原文', () => {
    expect(categoryArticlesPath({ id: 1, name: '项目' })).toBe(`/categories/1?name=${encodeURIComponent('项目')}`)
  })

  it('没有名称时只给列表地址', () => {
    expect(categoryArticlesPath({ id: 1 })).toBe('/categories/1')
    expect(tagArticlesPath({ id: 2, name: '  ' })).toBe('/tags/2')
  })
})

describe('notificationTarget', () => {
  it('带上 comment 参数, 文章页才能定位到那条评论', () => {
    expect(notificationTarget({ article_id: 7, comment_id: 12 })).toBe('/article/7?comment=12')
  })

  it('没有 comment_id 时只跳文章', () => {
    expect(notificationTarget({ article_id: 7, comment_id: 0 })).toBe('/article/7')
  })

  it('没有关联文章时不跳转', () => {
    expect(notificationTarget({ article_id: 0, comment_id: 3 })).toBeNull()
    expect(notificationTarget(null)).toBeNull()
  })
})

describe('说说通知的目标和文案', () => {
  it('type 3/4 跳到说说页, 不是文章页', () => {
    expect(notificationTarget({ type: 4, article_id: 5 })).toBe('/talk/5')
    expect(notificationTarget({ type: 3, article_id: 5, comment_id: 2 })).toBe('/talk/5?comment=2')
    // 文章类不受影响
    expect(notificationTarget({ type: 2, article_id: 5, comment_id: 2 })).toBe('/article/5?comment=2')
  })

  it('动作文案按类型区分', () => {
    expect(notificationActionText(1)).toBe('回复了你')
    expect(notificationActionText(2)).toBe('评论了你的文章')
    expect(notificationActionText(4)).toBe('评论了你的说说')
  })
})
