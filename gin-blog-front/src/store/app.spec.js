import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/app'

vi.mock('@/api', () => ({
  default: {
    getHomeData: vi.fn(),
    getPageList: vi.fn(),
  },
}))

const api = (await import('@/api')).default

describe('useAppStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    localStorage.clear()
    document.documentElement.classList.remove('dark')
    delete document.documentElement.dataset.style
    delete document.documentElement.dataset.effects
    delete document.documentElement.dataset.readingFont
  })

  afterEach(() => {
    // 「localStorage 不可用」用例会替换 Storage.prototype, 不能漏到后面的用例
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  // 氛围特效: 默认开, 关掉后要持久化并同步到 <html>, CSS 据此隐藏特效层
  it('氛围特效开关会持久化并同步到根元素', () => {
    const store = useAppStore()
    store.initEffects()
    expect(store.effects).toBe(true)
    expect(document.documentElement.dataset.effects).toBe('on')

    store.setEffects(false)
    expect(store.effects).toBe(false)
    expect(localStorage.getItem('blog-effects')).toBe('off')
    expect(document.documentElement.dataset.effects).toBe('off')

    // 新会话按存过的偏好恢复
    setActivePinia(createPinia())
    const next = useAppStore()
    next.initEffects()
    expect(next.effects).toBe(false)
  })

  // 正文字体: 默认 / 宋体, 存本地并同步到 <html>, CSS 按 data-reading-font 切字体
  it('正文字体偏好会持久化并同步到根元素', () => {
    const store = useAppStore()
    store.initReadingFont()
    expect(store.readingFont).toBe('sans')
    expect(document.documentElement.dataset.readingFont).toBe('sans')

    store.setReadingFont('serif')
    expect(localStorage.getItem('blog-reading-font')).toBe('serif')
    expect(document.documentElement.dataset.readingFont).toBe('serif')

    // 新会话按存过的偏好恢复
    setActivePinia(createPinia())
    const next = useAppStore()
    next.initReadingFont()
    expect(next.readingFont).toBe('serif')

    // 非法值回落到默认字体
    next.setReadingFont('comic')
    expect(next.readingFont).toBe('sans')
  })

  // 朗读语速: 三档, 存本地, 非法值回落到正常
  it('朗读语速偏好会持久化', () => {
    const store = useAppStore()
    store.initSpeechRate()
    expect(store.speechRate).toBe(1)

    store.setSpeechRate(1.2)
    expect(localStorage.getItem('blog-speech-rate')).toBe('1.2')

    // 非法值回落
    store.setSpeechRate(2.5)
    expect(store.speechRate).toBe(1)

    store.setSpeechRate(0.9)
    setActivePinia(createPinia())
    const next = useAppStore()
    next.initSpeechRate()
    expect(next.speechRate).toBe(0.9)
  })

  it('弹框开关只改对应字段', () => {
    const store = useAppStore()

    store.setLoginFlag(true)
    store.setSearchFlag(true)
    expect(store.loginFlag).toBe(true)
    expect(store.searchFlag).toBe(true)
    expect(store.registerFlag).toBe(false)

    store.setLoginFlag(false)
    expect(store.loginFlag).toBe(false)
  })

  it('getBlogInfo 写入统计数据, 并补全站点头像地址', async () => {
    api.getHomeData.mockResolvedValue({
      code: 0,
      data: {
        article_count: 3,
        category_count: 2,
        tag_count: 5,
        view_count: 100,
        blog_config: { website_name: '博客', website_avatar: 'public/uploaded/avatar.png' },
      },
    })

    const store = useAppStore()
    await store.getBlogInfo()

    expect(store.articleCount).toBe(3)
    expect(store.tagCount).toBe(5)
    expect(store.viewCount).toBe(100)
    expect(store.blogConfig.website_avatar).toBe('/public/uploaded/avatar.png')
  })

  it('getBlogInfo 遇到业务错误码时 reject, 不写脏数据', async () => {
    api.getHomeData.mockResolvedValue({ code: 9999, message: '服务异常' })

    const store = useAppStore()
    await expect(store.getBlogInfo()).rejects.toMatchObject({ code: 9999 })
    expect(store.articleCount).toBe(0)
  })

  it('getPageList 给每个页面封面拼上后端地址', async () => {
    api.getPageList.mockResolvedValue({
      code: 0,
      data: [
        { name: '首页', label: 'home', cover: 'public/uploaded/home.png' },
        { name: '归档', label: 'archive', cover: 'https://cdn.com/archive.png' },
      ],
    })

    const store = useAppStore()
    await store.getPageList()

    expect(store.pageList).toHaveLength(2)
    expect(store.pageList[0].cover).toBe('/public/uploaded/home.png')
    // 已经是完整 URL 的不动
    expect(store.pageList[1].cover).toBe('https://cdn.com/archive.png')
  })

  it('toggleTheme 同时改 store、localStorage 和 html 的 class', () => {
    const store = useAppStore()

    store.toggleTheme()
    expect(store.theme).toBe('dark')
    expect(store.isDark).toBe(true)
    expect(localStorage.getItem('blog-theme')).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)

    store.toggleTheme()
    expect(store.theme).toBe('light')
    expect(localStorage.getItem('blog-theme')).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('initTheme 优先用存过的偏好', () => {
    localStorage.setItem('blog-theme', 'dark')

    const store = useAppStore()
    store.initTheme()

    expect(store.theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('initTheme 没有偏好时跟随系统', () => {
    // jsdom 没有实现 matchMedia, 直接塞一个假的
    const matchMedia = vi.fn().mockReturnValue({ matches: true })
    vi.stubGlobal('matchMedia', matchMedia)

    const store = useAppStore()
    store.initTheme()

    expect(matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)')
    expect(store.theme).toBe('dark')
    vi.unstubAllGlobals()
  })

  // 回归: 浏览器禁用站点数据时 localStorage 读写会抛 SecurityError,
  // initTheme / initFontSize 在 app.mount 之前跑, 不吞掉会整站白屏
  it('localStorage 不可用时启动仍不抛错, 用默认偏好', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }))

    const store = useAppStore()

    expect(() => store.initTheme()).not.toThrow()
    expect(() => store.initFontSize()).not.toThrow()
    expect(() => store.setTheme('dark')).not.toThrow()
    expect(store.fontSize).toBe('m')
    expect(document.documentElement.dataset.fontSize).toBe('m')
    vi.unstubAllGlobals()
  })

  it('setTheme 遇到非法值回落到浅色', () => {
    const store = useAppStore()

    store.setTheme('dark')
    store.setTheme('rainbow')

    expect(store.theme).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('主题风格: 默认晴空, 切换后写进 data-style 并持久化, 非法值回落默认', () => {
    const store = useAppStore()
    store.initTheme()
    expect(store.style).toBe('sky')
    expect(document.documentElement.dataset.style).toBe('sky')

    store.setStyle('aurora')
    expect(store.style).toBe('aurora')
    expect(localStorage.getItem('blog-style')).toBe('aurora')
    expect(document.documentElement.dataset.style).toBe('aurora')

    store.setStyle('rainbow')
    expect(store.style).toBe('sky')
  })

  it('切换风格 / 明暗时同步手机地址栏颜色 meta[name=theme-color]', () => {
    const store = useAppStore()
    store.initTheme()
    const meta = () => document.querySelector('meta[name="theme-color"]')?.content
    store.setTheme('light', { animate: false })
    expect(meta()).toBe('#f4f8fd')
    store.setStyle('aurora', { animate: false })
    expect(meta()).toBe('#f1edff')
    store.setTheme('dark', { animate: false })
    expect(meta()).toBe('#0e0c1a')
  })

  it('initTheme 读回存过的风格', () => {
    localStorage.setItem('blog-style', 'ink')
    const store = useAppStore()
    store.initTheme()

    expect(store.style).toBe('ink')
    expect(document.documentElement.dataset.style).toBe('ink')
  })

  // 跟随系统: 不存明暗偏好, 系统切换时页面跟着变; 手动选了浅色/深色后就不再跟
  it('跟随系统模式会监听系统明暗变化, 切回手动后停止监听', () => {
    let listener = null
    const query = {
      matches: false,
      addEventListener: vi.fn((_, fn) => (listener = fn)),
      removeEventListener: vi.fn(() => (listener = null)),
    }
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue(query))

    const store = useAppStore()
    localStorage.setItem('blog-theme', 'dark')
    store.setThemeMode('system')
    expect(store.themeMode).toBe('system')
    expect(store.theme).toBe('light')
    expect(localStorage.getItem('blog-theme')).toBeNull()

    listener({ matches: true })
    expect(store.theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)

    store.setThemeMode('light')
    expect(store.themeMode).toBe('light')
    expect(localStorage.getItem('blog-theme')).toBe('light')
    expect(listener).toBeNull()
    vi.unstubAllGlobals()
  })

  it('阅读字号默认中, 循环切换并持久化', () => {
    const store = useAppStore()
    store.initFontSize()

    expect(store.fontSize).toBe('m')
    expect(document.documentElement.dataset.fontSize).toBe('m')

    expect(store.cycleFontSize()).toBe('l')
    expect(localStorage.getItem('blog-font-size')).toBe('l')

    expect(store.cycleFontSize()).toBe('s')
    expect(store.cycleFontSize()).toBe('m')
  })

  it('存过的字号优先, 非法值回落到中', () => {
    localStorage.setItem('blog-font-size', 'l')

    const store = useAppStore()
    store.initFontSize()
    expect(store.fontSize).toBe('l')

    store.setFontSize('huge')
    expect(store.fontSize).toBe('m')
  })
})

// 未登录时点「点赞 / 收藏」: 登录成功后补做一次, 之后不能重复触发
describe('登录后补做动作', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('只执行一次, 执行后清空', () => {
    const store = useAppStore()
    const action = vi.fn()
    store.setAfterLogin(action)

    store.runAfterLogin()
    store.runAfterLogin()

    expect(action).toHaveBeenCalledTimes(1)
  })

  it('没有记录时调用不报错', () => {
    const store = useAppStore()
    expect(() => store.runAfterLogin()).not.toThrow()
  })

  it('关闭登录框可以放弃补做', () => {
    const store = useAppStore()
    const action = vi.fn()
    store.setAfterLogin(action)
    store.clearAfterLogin()

    store.runAfterLogin()

    expect(action).not.toHaveBeenCalled()
  })

  it('动作抛错不影响后续登录流程', () => {
    const store = useAppStore()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    store.setAfterLogin(() => {
      throw new Error('boom')
    })

    expect(() => store.runAfterLogin()).not.toThrow()
    expect(error).toHaveBeenCalled()
  })
})
