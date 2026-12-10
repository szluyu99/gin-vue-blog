import { defineStore } from 'pinia'
import { ref } from 'vue'

import { safeLocalStorage } from '@/utils/safe-storage'
import { buildThemeOverrides, DEFAULT_PRESET, isPreset } from '@/utils/theme'

// 系统偏好, 「跟随系统」时用; 模块级只建一次监听。
// 不用 vueuse 的 usePreferredDark: 它会把整个 @vueuse/core 带进入口 chunk,
// 而这里只需要一个 matchMedia 监听。
function usePreferredDark() {
  const dark = ref(false)
  const query = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null
  if (!query) {
    return dark
  }
  dark.value = query.matches
  const onChange = event => (dark.value = event.matches)
  if (query.addEventListener) {
    query.addEventListener('change', onChange)
  }
  else {
    query.addListener(onChange)
  }
  return dark
}

const preferredDark = usePreferredDark()

// 旧版本用 vueuse 的 useDark, 选择存在 vueuse-color-scheme 里, 升级后沿用
function legacyMode() {
  const v = safeLocalStorage.getItem('vueuse-color-scheme')
  if (v === 'dark' || v === 'light') {
    return v
  }
  return 'system'
}

export const useThemeStore = defineStore('theme-store', {
  persist: {
    key: 'gvb_admin_theme',
    pick: ['collapsed', 'watermarked', 'mode', 'preset'],
    // 站点数据被禁用时默认的 window.localStorage 一取就抛, 整站白屏
    storage: safeLocalStorage,
  },
  state: () => ({
    collapsed: false, // 侧边栏折叠
    watermarked: false, // 水印
    mode: legacyMode(), // light / dark / system
    preset: DEFAULT_PRESET, // 主色预设
  }),
  getters: {
    darkMode: state => state.mode === 'system' ? preferredDark.value : state.mode === 'dark',
    naiveThemeOverrides() {
      return buildThemeOverrides(this.preset, this.darkMode)
    },
  },
  actions: {
    switchWatermark() {
      this.watermarked = !this.watermarked
    },
    switchCollapsed() {
      this.collapsed = !this.collapsed
    },
    // 顶栏的快捷切换: 在浅 / 深之间来回, 不经过「跟随系统」
    switchDarkMode() {
      this.mode = this.darkMode ? 'light' : 'dark'
    },
    setMode(mode) {
      this.mode = ['light', 'dark', 'system'].includes(mode) ? mode : 'system'
    },
    setPreset(key) {
      this.preset = isPreset(key) ? key : DEFAULT_PRESET
    },
  },
})
