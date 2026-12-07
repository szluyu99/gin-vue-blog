import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { buildThemeOverrides, DEFAULT_PRESET, findPreset, mix, rgbTriplet, THEME_PRESETS } from './theme'

function luminance(hex) {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = Number.parseInt(hex.replace('#', '').slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

describe('后台主题预设', () => {
  // Naive 的主色按钮文字: 浅色主题是白字 (#FFF), 深色主题是黑字 (#000)
  it.each(THEME_PRESETS.map(p => [p.name, p]))('%s 浅色: 主色按钮白字 ≥ 4.5:1', (_, p) => {
    expect(contrast(p.light, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
  })

  it.each(THEME_PRESETS.map(p => [p.name, p]))('%s 深色: 主色按钮黑字 ≥ 4.5:1, 在深色卡片上 ≥ 3:1', (_, p) => {
    expect(contrast(p.dark, '#000000')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(p.dark, '#18181d')).toBeGreaterThanOrEqual(3)
  })

  it('默认预设保留原来的青黛主色', () => {
    expect(DEFAULT_PRESET).toBe('teal')
    expect(buildThemeOverrides('teal', false).common.primaryColor).toBe('#316C72')
  })

  it('未知预设回落到默认', () => {
    expect(findPreset('nope').key).toBe(DEFAULT_PRESET)
    expect(buildThemeOverrides('nope', false).common.primaryColor).toBe('#316C72')
  })

  it('深色模式换成亮一档的主色, 卡片底色变深', () => {
    const dark = buildThemeOverrides('violet', true).common
    expect(dark.primaryColor).toBe(findPreset('violet').dark)
    expect(dark.cardColor).toBe('#18181d')
  })

  it('浅色也写全卡片 / 弹窗底色, 否则切回浅色时 CSS 变量残留深色值', () => {
    const light = buildThemeOverrides('sky', false).common
    expect(light.cardColor).toBe('#ffffff')
    expect(light.modalColor).toBe('#ffffff')
    expect(light.popoverColor).toBe('#ffffff')
  })

  it('hover 比主色亮, pressed 比主色暗', () => {
    const c = buildThemeOverrides('forest', false).common
    expect(luminance(c.primaryColorHover)).toBeGreaterThan(luminance(c.primaryColor))
    expect(luminance(c.primaryColorPressed)).toBeLessThan(luminance(c.primaryColor))
  })

  // Naive 默认 textColor3 = #767c82, 白底只有 4.22:1; 仪表盘统计标签用的就是它
  // 成功 / 警告标签的文字压在各自的淡色底上, 默认只有 3.4 / 3.3:1
  it('浅色次要文字和状态标签 >= 4.5:1', () => {
    const light = buildThemeOverrides('teal', false)
    expect(contrast(light.common.textColor3, '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(light.common.textColor3, '#f4f6fa')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(light.Tag.textColorSuccess, '#e3f4eb')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(light.Tag.textColorWarning, '#fdf1de')).toBeGreaterThanOrEqual(4.5)
  })

  // 深色下 Naive 的标签底色是成功色叠在深色卡片上, 文字要亮一档
  // (基础配置里成功色固定成浅色主题的 #18a058, 直接用只有 4.25:1)
  it('深色成功标签 >= 4.5:1', () => {
    const dark = buildThemeOverrides('teal', true)
    expect(dark.common.textColor3).toBeUndefined()
    expect(dark.Tag.textColorWarning).toBeUndefined()
    expect(contrast(dark.Tag.textColorSuccess, '#182e26')).toBeGreaterThanOrEqual(4.5)
  })

  it('mix / rgbTriplet', () => {
    expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080')
    expect(rgbTriplet('#316C72')).toBe('49 108 114')
  })
})

describe('首屏主题脚本 public/resource/loading.js', () => {
  const src = readFileSync(resolve(__dirname, '../../public/resource/loading.js'), 'utf-8')

  it.each(THEME_PRESETS.map(p => [p.key, p]))('%s 的色值和 THEME_PRESETS 一致', (key, p) => {
    expect(src).toContain(`${key}: ['${p.light}', '${p.dark}']`)
  })

  function run(storage, prefersDark = false) {
    document.documentElement.className = ''
    document.documentElement.removeAttribute('style')
    localStorage.clear()
    Object.entries(storage).forEach(([k, v]) => localStorage.setItem(k, v))
    window.matchMedia = () => ({ matches: prefersDark })
    // eslint-disable-next-line no-new-func
    new Function(src)()
    const el = document.documentElement
    return { dark: el.classList.contains('dark'), rgb: el.style.getPropertyValue('--primary-rgb') }
  }

  it('按保存的 mode / preset 套深色和主色', () => {
    expect(run({ gvb_admin_theme: JSON.stringify({ mode: 'dark', preset: 'violet' }) })).toEqual({ dark: true, rgb: '160 140 255' })
  })

  it('跟随系统时看 prefers-color-scheme', () => {
    expect(run({ gvb_admin_theme: JSON.stringify({ mode: 'system' }) }, true).dark).toBe(true)
    expect(run({}, false)).toEqual({ dark: false, rgb: '49 108 114' })
  })

  it('沿用旧版 vueuse-color-scheme, 坏数据不报错', () => {
    expect(run({ 'vueuse-color-scheme': 'dark' }).dark).toBe(true)
    expect(run({ gvb_admin_theme: '{bad json' }).rgb).toBe('49 108 114')
  })
})
