import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { THEME_STYLES, themeColorOf } from '@/utils/theme'

// 在一个假的 document 里跑 public/js/theme.js, 拿到它首屏设置的 theme-color
function runFirstPaint(saved) {
  const attrs = {}
  const meta = {
    setAttribute: (k, v) => {
      attrs[k] = v
    },
  }
  const classes = new Set()
  const root = {
    classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    setAttribute: () => {},
  }
  const store = { ...saved }
  runInNewContext(readFileSync(resolve(__dirname, '../../public/js/theme.js'), 'utf8'), {
    document: { documentElement: root, querySelector: () => meta },
    localStorage: { getItem: k => store[k] ?? null },
    window: { matchMedia: () => ({ matches: false }) },
  })
  return attrs.content
}

describe('theme-color', () => {
  it.each(THEME_STYLES.flatMap(t => [[t.key, 'light'], [t.key, 'dark']]))('首屏脚本 %s/%s 的地址栏颜色和 THEME_STYLES 一致', (style, mode) => {
    expect(runFirstPaint({ 'blog-style': style, 'blog-theme': mode })).toBe(themeColorOf(style, mode === 'dark'))
  })

  it('未知风格回落到晴空', () => {
    expect(themeColorOf('rainbow', false)).toBe(themeColorOf('sky', false))
    expect(runFirstPaint({ 'blog-style': 'rainbow' })).toBe(themeColorOf('sky', false))
  })
})
