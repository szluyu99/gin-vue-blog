import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useThemeStore } from './theme'

describe('后台主题 store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('没有旧设置时跟随系统', () => {
    expect(useThemeStore().mode).toBe('system')
  })

  it('沿用旧版 useDark 存的明暗选择', () => {
    localStorage.setItem('vueuse-color-scheme', 'dark')
    const store = useThemeStore()
    expect(store.mode).toBe('dark')
    expect(store.darkMode).toBe(true)
  })

  it('switchDarkMode 在浅 / 深之间切换, setMode 拒绝非法值', () => {
    const store = useThemeStore()
    store.setMode('light')
    store.switchDarkMode()
    expect(store.mode).toBe('dark')
    store.switchDarkMode()
    expect(store.mode).toBe('light')
    store.setMode('purple')
    expect(store.mode).toBe('system')
  })

  it('换主色预设后 Naive 覆盖跟着变, 非法预设回落默认', () => {
    const store = useThemeStore()
    store.setMode('light')
    store.setPreset('rose')
    expect(store.naiveThemeOverrides.common.primaryColor).toBe('#C9306A')
    store.setPreset('nope')
    expect(store.preset).toBe('teal')
  })
})
