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
  {
    key: 'neon',
    name: '霓虹',
    desc: '电紫青蓝，深色像夜景灯牌',
    swatch: { light: ['#f7f5ff', '#6d28d9', '#a21caf'], dark: ['#08070f', '#67e8f9', '#f0abfc'] },
  },
  {
    key: 'seasalt',
    name: '海盐',
    desc: '薄荷青 + 珊瑚橙，清透潮湿',
    swatch: { light: ['#f3fbf9', '#0f766e', '#c2410c'], dark: ['#08110f', '#5eead4', '#fdba74'] },
  },
  {
    key: 'dusk',
    name: '暮云',
    desc: '薰衣草紫 + 暖桃，黄昏色调',
    swatch: { light: ['#faf7fd', '#5c3f99', '#9a3412'], dark: ['#141019', '#c4b5fd', '#fdba74'] },
  },
  {
    key: 'snow',
    name: '初雪',
    desc: '冰蓝 + 暖琥珀，清冷冬日',
    swatch: { light: ['#fbfdff', '#2f6f9f', '#b45309'], dark: ['#0d1620', '#93c5fd', '#fbbf24'] },
  },
  {
    key: 'amber',
    name: '琥珀',
    desc: '蜜糖棕 + 青玉，暖而不燥',
    swatch: { light: ['#fdf8ef', '#a16207', '#0f766e'], dark: ['#171310', '#fbbf24', '#5eead4'] },
  },
  {
    key: 'press',
    name: '印刷',
    desc: '暖纸朱红，书刊版式',
    swatch: { light: ['#f7f2e8', '#1e1b18', '#9e2f21'], dark: ['#141210', '#e9e3d6', '#e07a64'] },
  },
]

export const DEFAULT_STYLE = 'sky'

export const THEME_MODES = [
  { key: 'light', name: '浅色', icon: 'i-mdi:weather-sunny' },
  { key: 'dark', name: '深色', icon: 'i-mdi:weather-night' },
  { key: 'system', name: '跟随系统', icon: 'i-mdi:monitor' },
]

// 手机浏览器地址栏 / 状态栏的颜色: 取当前风格的底色 (面板色块第一格)。
// public/js/theme.js 首屏也会设一次, 两边的色值由 theme.spec.js 校验一致
export function themeColorOf(style, dark) {
  const item = THEME_STYLES.find(t => t.key === style) ?? THEME_STYLES.find(t => t.key === DEFAULT_STYLE)
  return item.swatch[dark ? 'dark' : 'light'][0]
}

// 按 <html> 上当前的 dark 类和 data-style 同步 <meta name="theme-color">
export function syncThemeColor() {
  const root = document.documentElement
  let meta = document.querySelector('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  meta.content = themeColorOf(root.dataset.style, root.classList.contains('dark'))
}

export function isThemeStyle(key) {
  return THEME_STYLES.some(item => item.key === key)
}

// 圆形展开的半径: 从点击位置到最远那个角的距离, 保证整屏都被盖到
export function themeRevealRadius(x, y, width = window.innerWidth, height = window.innerHeight) {
  return Math.ceil(Math.hypot(Math.max(x, width - x), Math.max(y, height - y)))
}

// 切换瞬间给根元素挂一个过渡类, 颜色平滑渐变; 结束后摘掉, 免得平时的 hover 动画也被拖慢
let transitionTimer = null
export function withThemeTransition(fn, origin) {
  const root = document.documentElement
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const canReveal = !reduce
    && root.dataset.effects !== 'off'
    && typeof document.startViewTransition === 'function'
    && Number.isFinite(origin?.x)
    && Number.isFinite(origin?.y)

  if (canReveal) {
    const x = Math.round(origin.x)
    const y = Math.round(origin.y)
    root.style.setProperty('--theme-reveal-x', `${x}px`)
    root.style.setProperty('--theme-reveal-y', `${y}px`)
    root.style.setProperty('--theme-reveal-r', `${themeRevealRadius(x, y)}px`)
    root.classList.add('theme-reveal')
    const cleanup = () => {
      root.classList.remove('theme-reveal')
      root.style.removeProperty('--theme-reveal-x')
      root.style.removeProperty('--theme-reveal-y')
      root.style.removeProperty('--theme-reveal-r')
    }
    try {
      const transition = document.startViewTransition(() => fn())
      transition.finished.finally(cleanup)
      return
    }
    catch {
      // 浏览器抛错时退回下面的颜色渐变, 用户至少能看到切换生效
      cleanup()
    }
  }

  if (!reduce) {
    root.classList.add('theme-transition')
  }
  fn()
  clearTimeout(transitionTimer)
  transitionTimer = setTimeout(() => root.classList.remove('theme-transition'), 400)
}
