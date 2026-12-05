import { defineStore } from 'pinia'
import api from '@/api'
import { convertImgUrl } from '@/utils'

const THEME_KEY = 'blog-theme'
const FONT_SIZE_KEY = 'blog-font-size'
const FONT_SIZES = ['s', 'm', 'l']

// 没存过偏好时跟随系统, 存过就以用户的选择为准
function initialTheme() {
  const saved = localStorage.getItem(THEME_KEY)
  if (saved === 'dark' || saved === 'light') {
    return saved
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function initialFontSize() {
  const saved = localStorage.getItem(FONT_SIZE_KEY)
  return FONT_SIZES.includes(saved) ? saved : 'm'
}

export const useAppStore = defineStore('app', {
  state: () => ({
    searchFlag: false,
    loginFlag: false,
    registerFlag: false,
    forgotFlag: false,
    collapsed: false, // 侧边栏折叠（移动端）
    theme: 'light', // light | dark, 由 initTheme 校正
    fontSize: 'm', // s | m | l, 只影响文章正文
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

    // 入口处调用一次, 把 store 和 <html> 的 class 对齐
    initTheme() {
      this.setTheme(initialTheme())
    },
    setTheme(theme) {
      this.theme = theme === 'dark' ? 'dark' : 'light'
      localStorage.setItem(THEME_KEY, this.theme)
      document.documentElement.classList.toggle('dark', this.theme === 'dark')
    },
    toggleTheme() {
      this.setTheme(this.theme === 'dark' ? 'light' : 'dark')
    },

    // 阅读字号: 入口处对齐一次, 点击工具条循环切换
    initFontSize() {
      this.setFontSize(initialFontSize())
    },
    setFontSize(size) {
      this.fontSize = FONT_SIZES.includes(size) ? size : 'm'
      localStorage.setItem(FONT_SIZE_KEY, this.fontSize)
      document.documentElement.dataset.fontSize = this.fontSize
    },
    cycleFontSize() {
      const index = FONT_SIZES.indexOf(this.fontSize)
      this.setFontSize(FONT_SIZES[(index + 1) % FONT_SIZES.length])
      return this.fontSize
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
