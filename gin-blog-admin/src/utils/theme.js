import themes from '@/assets/themes'

/*
后台主题: 主色预设 × 明暗(浅色 / 深色 / 跟随系统)

Naive UI 的颜色全部走 themeOverrides, 这里按「主色 + 是否深色」算出一整套 common,
hover / pressed 由主色混白 / 混黑得到, 不用每套手填四个色值。
深色模式下 Naive 的主色按钮文字是黑色, 所以深色主色要选亮一些的版本。
*/
export const THEME_PRESETS = [
  { key: 'teal', name: '青黛', light: '#316C72', dark: '#5BB5BD' },
  { key: 'sky', name: '晴空', light: '#1570D6', dark: '#5AAEF7' },
  { key: 'violet', name: '极光', light: '#6A48F0', dark: '#A08CFF' },
  { key: 'rose', name: '樱花', light: '#C9306A', dark: '#F27BB4' },
  { key: 'forest', name: '森林', light: '#137A57', dark: '#3CC795' },
]

export const DEFAULT_PRESET = 'teal'

export const THEME_MODES = [
  { key: 'light', name: '浅色', icon: 'i-mdi:white-balance-sunny' },
  { key: 'dark', name: '深色', icon: 'i-mdi:moon-waning-crescent' },
  { key: 'system', name: '跟随系统', icon: 'i-mdi:monitor' },
]

export function isPreset(key) {
  return THEME_PRESETS.some(p => p.key === key)
}

export function findPreset(key) {
  return THEME_PRESETS.find(p => p.key === key) ?? THEME_PRESETS[0]
}

function hexToRgb(hex) {
  const v = hex.replace('#', '').slice(0, 6)
  return [0, 2, 4].map(i => Number.parseInt(v.slice(i, i + 2), 16))
}

function rgbToHex(rgb) {
  return `#${rgb.map(c => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

// 把 hex 按 weight (0~1) 混向 target
export function mix(hex, target, weight) {
  const a = hexToRgb(hex)
  const b = hexToRgb(target)
  return rgbToHex(a.map((c, i) => c + (b[i] - c) * weight))
}

// "R G B" 三元组, 给 UnoCSS 的 rgb(var(--primary-rgb) / <alpha-value>) 用
export function rgbTriplet(hex) {
  return hexToRgb(hex).join(' ')
}

/**
 * 按主色预设和明暗算出 Naive 的 themeOverrides
 */
export function buildThemeOverrides(presetKey, dark) {
  const preset = findPreset(presetKey)
  const primary = dark ? preset.dark : preset.light
  const base = themes.naiveThemeOverrides.common
  return {
    common: {
      ...base,
      primaryColor: primary,
      primaryColorHover: mix(primary, '#FFFFFF', 0.15),
      primaryColorPressed: mix(primary, '#000000', 0.18),
      primaryColorSuppl: mix(primary, '#FFFFFF', 0.15),
      borderRadius: '8px',
      borderRadiusSmall: '6px',
      ...(dark
        ? { bodyColor: '#101014', cardColor: '#18181d', modalColor: '#1d1d23', popoverColor: '#1f1f25' }
        // 浅色也要写全: CSS 变量是逐个 setProperty 的, 不写会残留深色时的值
        : {
            bodyColor: '#f4f6fa',
            cardColor: '#ffffff',
            modalColor: '#ffffff',
            popoverColor: '#ffffff',
            // Naive 默认的 textColor3 (#767c82) 在白底上只有 4.22:1,
            // 仪表盘的统计标签就是用它, 14px 小字太浅; 压深到 5.78:1
            textColor3: '#5f6673',
          }),
    },
    Card: {
      borderRadius: '14px',
    },
    Menu: {
      itemHeight: '42px',
      borderRadius: '10px',
    },
    Tag: {
      borderRadius: '999px',
      // 浅色下成功 / 警告标签的文字原来是 #18a058 / #f0a020,
      // 压在各自的淡色底上只有 3.4 / 3.3:1; 只改文字, 底色保持 Naive 的淡色。
      // 深色的成功色来自基础配置里的 #18a058 (不是 Naive 深色主题的亮绿),
      // 在深色底上只有 4.25:1, 也换亮一档
      ...(dark
        ? { textColorSuccess: '#4ADE80' }
        : { textColorSuccess: '#0A6B3A', textColorWarning: '#8A5A00' }),
    },
    Button: {
      borderRadiusMedium: '8px',
      borderRadiusLarge: '10px',
    },
    Input: {
      borderRadius: '8px',
    },
    DataTable: {
      borderRadius: '10px',
    },
  }
}
