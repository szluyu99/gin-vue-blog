import { defineStore } from 'pinia'
import api from '@/api'
import { convertImgUrl } from '@/utils'
import { safeStorage } from '@/utils/safe-storage'
import { DEFAULT_STYLE, isThemeStyle, syncThemeColor, withThemeTransition } from '@/utils/theme'

const THEME_KEY = 'blog-theme'
const STYLE_KEY = 'blog-style'
const FONT_SIZE_KEY = 'blog-font-size'
const EFFECTS_KEY = 'blog-effects'
const READING_FONT_KEY = 'blog-reading-font'
const READING_FONTS = ['sans', 'serif']
const SPEECH_RATE_KEY = 'blog-speech-rate'
const SPEECH_RATES = [0.9, 1, 1.2]
const FONT_SIZES = ['s', 'm', 'l']

function systemTheme() {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

// 明暗模式: 存过 light/dark 就以用户的选择为准, 没存过就是「跟随系统」
function initialThemeMode() {
  const saved = safeStorage.getItem(THEME_KEY)
  return saved === 'dark' || saved === 'light' ? saved : 'system'
}

function initialStyle() {
  const saved = safeStorage.getItem(STYLE_KEY)
  return isThemeStyle(saved) ? saved : DEFAULT_STYLE
}

function applyTheme(theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  syncThemeColor()
}

// 跟随系统时监听系统明暗变化; 切到手动模式就停止监听
let systemQuery = null
let systemListener = null
function watchSystemTheme(store) {
  systemQuery?.removeEventListener?.('change', systemListener)
  systemQuery = null
  systemListener = null
  if (store && window.matchMedia) {
    systemListener = (e) => {
      if (store.themeMode === 'system') {
        withThemeTransition(() => {
          store.theme = e.matches ? 'dark' : 'light'
          applyTheme(store.theme)
        })
      }
    }
    systemQuery = window.matchMedia('(prefers-color-scheme: dark)')
    systemQuery.addEventListener?.('change', systemListener)
  }
}

// 氛围特效: 默认开, 用户关过就记住; 减少动效偏好由 CSS 兜底降级
function initialEffects() {
  return safeStorage.getItem(EFFECTS_KEY) !== 'off'
}

function initialFontSize() {
  const saved = safeStorage.getItem(FONT_SIZE_KEY)
  return FONT_SIZES.includes(saved) ? saved : 'm'
}

// 正文用默认字体还是衬线(宋体): 长文有人更习惯宋体, 只影响文章正文
function initialReadingFont() {
  const saved = safeStorage.getItem(READING_FONT_KEY)
  return READING_FONTS.includes(saved) ? saved : 'sans'
}

// 朗读语速: 慢 / 正常 / 快三档, 存本地
function initialSpeechRate() {
  const saved = Number(safeStorage.getItem(SPEECH_RATE_KEY))
  return SPEECH_RATES.includes(saved) ? saved : 1
}

// 登录成功后要补做的动作(点赞 / 收藏): 用户没登录时点了按钮, 弹登录框,
// 登录完成后自动把刚才的操作做完。只留一个, 后点的覆盖先点的。
// 存在模块级而不是 state: 函数不需要响应式, 也不该被持久化插件序列化。
let afterLogin = null

export const useAppStore = defineStore('app', {
  state: () => ({
    searchFlag: false,
    loginFlag: false,
    registerFlag: false,
    forgotFlag: false,
    collapsed: false, // 侧边栏折叠（移动端）
    theme: 'light', // light | dark, 实际生效的明暗, 由 initTheme 校正
    themeMode: 'system', // light | dark | system, 用户的选择
    style: DEFAULT_STYLE, // 主题风格, 见 utils/theme.js 的 THEME_STYLES
    themePanelFlag: false, // 主题面板是否打开
    fontSize: 'm', // s | m | l, 只影响文章正文
    readingFont: 'sans', // sans | serif, 只影响文章正文字体
    speechRate: 1, // 0.9 | 1 | 1.2, 只影响文章朗读
    effects: true, // 氛围光等装饰特效, 关闭后只保留静态样式
    // 刚注册完带过去给登录框填的用户名: 只在本次会话有效, 刷新就没了
    prefillUsername: '',

    page_list: [], // 页面数据
    // TODO: 优化
    blogInfo: {
      article_count: 0,
      category_count: 0,
      tag_count: 0,
      view_count: 0,
      user_count: 0,
    },
    blog_config: {
      website_name: '阵、雨的个人博客',
      website_author: '阵、雨',
      website_intro: '往事随风而去',
      website_avatar: '',
    },
  }),
  getters: {
    isMobile: () => !!navigator.userAgent.match(/(phone|pad|pod|iPhone|iPod|ios|iPad|Android|Mobile|BlackBerry|IEMobile|MQQBrowser|JUC|Fennec|wOSBrowser|BrowserNG|WebOS|Symbian|Windows Phone)/i),
    articleCount: state => state.blogInfo.article_count ?? 0,
    categoryCount: state => state.blogInfo.category_count ?? 0,
    tagCount: state => state.blogInfo.tag_count ?? 0,
    viewCount: state => state.blogInfo.view_count ?? 0,
    pageList: state => state.page_list ?? [],
    blogConfig: state => state.blog_config,
    isDark: state => state.theme === 'dark',
  },
  actions: {
    setCollapsed(flag) { this.collapsed = flag },
    setLoginFlag(flag) { this.loginFlag = flag },
    setRegisterFlag(flag) { this.registerFlag = flag },
    setForgotFlag(flag) { this.forgotFlag = flag },
    setSearchFlag(flag) { this.searchFlag = flag },
    setPrefillUsername(username) { this.prefillUsername = username ?? '' },

    // 未登录时点了「点赞 / 收藏」: 记下登录后要补做的动作, 再打开登录框
    setAfterLogin(fn) { afterLogin = fn },
    // 登录成功后调用: 取出并清空, 只执行一次
    runAfterLogin() {
      const fn = afterLogin
      afterLogin = null
      if (!fn) {
        return
      }
      try {
        fn()
      }
      catch (err) {
        console.error(err)
      }
    },
    // 关闭登录框 / 转去注册时放弃补做, 免得很久以后一次登录突然触发
    clearAfterLogin() { afterLogin = null },

    setThemePanelFlag(flag) { this.themePanelFlag = flag },

    // 入口处调用一次, 把 store 和 <html> 的 class / data-style 对齐
    initTheme() {
      this.setStyle(initialStyle(), { animate: false })
      const mode = initialThemeMode()
      if (mode === 'system') {
        this.setThemeMode('system', { animate: false })
      }
      else {
        this.setTheme(mode, { animate: false })
      }
    },
    // 手动指定浅色 / 深色; 非法值回落到浅色
    setTheme(theme, { animate = true } = {}) {
      const apply = () => {
        this.theme = theme === 'dark' ? 'dark' : 'light'
        this.themeMode = this.theme
        safeStorage.setItem(THEME_KEY, this.theme)
        watchSystemTheme(null)
        applyTheme(this.theme)
      }
      animate ? withThemeTransition(apply) : apply()
    },
    // 三选一: light / dark / system; system 时不存偏好, 每次按系统算
    setThemeMode(mode, { animate = true } = {}) {
      if (mode !== 'system') {
        this.setTheme(mode, { animate })
        return
      }
      const apply = () => {
        this.themeMode = 'system'
        safeStorage.removeItem(THEME_KEY)
        this.theme = systemTheme()
        applyTheme(this.theme)
        watchSystemTheme(this)
      }
      animate ? withThemeTransition(apply) : apply()
    },
    toggleTheme() {
      this.setTheme(this.theme === 'dark' ? 'light' : 'dark')
    },
    setStyle(style, { animate = true, origin } = {}) {
      const apply = () => {
        this.style = isThemeStyle(style) ? style : DEFAULT_STYLE
        safeStorage.setItem(STYLE_KEY, this.style)
        document.documentElement.dataset.style = this.style
        syncThemeColor()
      }
      animate ? withThemeTransition(apply, origin) : apply()
    },

    // 氛围特效开关: 持久化 + 同步到 <html data-effects>, CSS 据此隐藏特效层
    initEffects() {
      this.effects = initialEffects()
      this.applyEffects()
    },
    applyEffects() {
      document.documentElement.dataset.effects = this.effects ? 'on' : 'off'
    },
    setEffects(on) {
      this.effects = !!on
      safeStorage.setItem(EFFECTS_KEY, this.effects ? 'on' : 'off')
      this.applyEffects()
    },
    toggleEffects() {
      this.setEffects(!this.effects)
    },

    // 阅读字号: 入口处对齐一次, 点击工具条循环切换
    initFontSize() {
      this.setFontSize(initialFontSize())
    },
    setFontSize(size) {
      this.fontSize = FONT_SIZES.includes(size) ? size : 'm'
      safeStorage.setItem(FONT_SIZE_KEY, this.fontSize)
      document.documentElement.dataset.fontSize = this.fontSize
    },
    cycleFontSize() {
      const index = FONT_SIZES.indexOf(this.fontSize)
      this.setFontSize(FONT_SIZES[(index + 1) % FONT_SIZES.length])
      return this.fontSize
    },

    // 正文字体: 入口处对齐一次, 在主题面板里切换
    initReadingFont() {
      this.setReadingFont(initialReadingFont())
    },
    setReadingFont(font) {
      this.readingFont = READING_FONTS.includes(font) ? font : 'sans'
      safeStorage.setItem(READING_FONT_KEY, this.readingFont)
      document.documentElement.dataset.readingFont = this.readingFont
    },

    // 朗读语速: 入口处对齐一次, 主题面板里切换
    initSpeechRate() {
      this.setSpeechRate(initialSpeechRate())
    },
    setSpeechRate(rate) {
      const value = Number(rate)
      this.speechRate = SPEECH_RATES.includes(value) ? value : 1
      safeStorage.setItem(SPEECH_RATE_KEY, String(this.speechRate))
    },

    async getBlogInfo() {
      try {
        const resp = await api.getHomeData()
        if (resp.code === 0) {
          this.blogInfo = resp.data
          this.blog_config = resp.data.blog_config
          this.blog_config.website_avatar = convertImgUrl(this.blog_config.website_avatar)
        }
        else {
          return Promise.reject(resp)
        }
      }
      catch (err) {
        return Promise.reject(err)
      }
    },

    async getPageList() {
      const resp = await api.getPageList()
      if (resp.code === 0) {
        this.page_list = resp.data
        this.page_list?.forEach(e => (e.cover = convertImgUrl(e.cover)))
      }
    },
  },
})
