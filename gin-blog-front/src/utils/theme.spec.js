import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { THEME_STYLES, themeColorOf, themeRevealRadius, withThemeTransition } from '@/utils/theme'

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

describe('主题切换过渡', () => {
  afterEach(() => {
    delete document.startViewTransition
    const root = document.documentElement
    root.classList.remove('theme-reveal', 'theme-transition')
    root.style.removeProperty('--theme-reveal-x')
    root.style.removeProperty('--theme-reveal-y')
    root.style.removeProperty('--theme-reveal-r')
  })

  it('圆形半径取到最远的那个角', () => {
    expect(themeRevealRadius(50, 61, 1000, 600)).toBe(Math.ceil(Math.hypot(950, 539)))
    expect(themeRevealRadius(500, 300, 1000, 600)).toBe(Math.ceil(Math.hypot(500, 300)))
  })

  // 支持的浏览器里用圆形展开, 动画结束后把临时类和变量都清掉
  it('有 View Transition 时圆形展开, finished 后清理', async () => {
    let resolveFinished
    const finished = new Promise((resolve) => {
      resolveFinished = resolve
    })
    document.startViewTransition = (callback) => {
      callback()
      return { finished }
    }
    const apply = vi.fn()
    withThemeTransition(apply, { x: 50.4, y: 60.6 })

    const root = document.documentElement
    expect(apply).toHaveBeenCalledTimes(1)
    expect(root.classList.contains('theme-reveal')).toBe(true)
    expect(root.style.getPropertyValue('--theme-reveal-x')).toBe('50px')
    expect(root.style.getPropertyValue('--theme-reveal-y')).toBe('61px')
    expect(root.style.getPropertyValue('--theme-reveal-r')).toBe(`${themeRevealRadius(50, 61)}px`)

    resolveFinished()
    await finished.finally(() => {})
    await Promise.resolve()
    expect(root.classList.contains('theme-reveal')).toBe(false)
    expect(root.style.getPropertyValue('--theme-reveal-x')).toBe('')
  })

  it('没有 View Transition 时退回颜色过渡', () => {
    const apply = vi.fn()
    withThemeTransition(apply)

    expect(apply).toHaveBeenCalledTimes(1)
    expect(document.documentElement.classList.contains('theme-transition')).toBe(true)
  })
})
