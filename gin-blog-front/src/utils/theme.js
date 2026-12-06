/*
主题风格清单

和 styles/themes.css 里的 [data-style] 一一对应; 新增风格时两边一起改。
swatch 只用于主题面板里的预览色块(浅色 / 深色各三格: 底色、主色、强调色),
真正生效的颜色以 themes.css 为准。
*/
export const THEME_STYLES = [
  {
    key: 'sky',
    name: '晴空',
    desc: '天蓝 + 暖橙，清爽明亮',
    swatch: { light: ['#f4f8fd', '#0a72b7', '#ff5419'], dark: ['#171b21', '#60bcf8', '#ff8a60'] },
  },
  {
    key: 'aurora',
    name: '极光',
    desc: '紫青渐变 + 毛玻璃卡片',
    swatch: { light: ['#f1edff', '#6c48ff', '#12a191'], dark: ['#0e0c1a', '#9d86ff', '#2dd4bf'] },
  },
  {
    key: 'sakura',
    name: '樱花',
    desc: '柔粉暖白，圆润可爱',
    swatch: { light: ['#fff4f8', '#d61675', '#e86b05'], dark: ['#1a1316', '#f472b6', '#fda45f'] },
  },
  {
    key: 'forest',
    name: '森林',
    desc: '墨绿琥珀，纸张质感',
    swatch: { light: ['#f6f4ec', '#0d7a5a', '#d97706'], dark: ['#121814', '#34c792', '#f59e0b'] },
  },
  {
    key: 'ink',
    name: '纸墨',
    desc: '黑白衬线，专注阅读',
    swatch: { light: ['#f8f6f1', '#262626', '#b91c1c'], dark: ['#141311', '#e6e2da', '#f87171'] },
  },
]

export const DEFAULT_STYLE = 'sky'

export const THEME_MODES = [
  { key: 'light', name: '浅色', icon: 'i-mdi:weather-sunny' },
  { key: 'dark', name: '深色', icon: 'i-mdi:weather-night' },
  { key: 'system', name: '跟随系统', icon: 'i-mdi:monitor' },
]

export function isThemeStyle(key) {
  return THEME_STYLES.some(item => item.key === key)
}

// 切换瞬间给根元素挂一个过渡类, 颜色平滑渐变; 结束后摘掉, 免得平时的 hover 动画也被拖慢
let transitionTimer = null
export function withThemeTransition(fn) {
  const root = document.documentElement
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (!reduce) {
    root.classList.add('theme-transition')
  }
  fn()
  clearTimeout(transitionTimer)
  transitionTimer = setTimeout(() => root.classList.remove('theme-transition'), 400)
}
