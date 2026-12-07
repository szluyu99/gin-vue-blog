import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { THEME_STYLES } from '@/utils/theme'

/*
主题对比度守门: 直接解析 themes.css, 按 WCAG 2.x 公式算每种「风格 × 明暗」的对比度。
- 正文 / 次要文字放在卡片底色上: >= 4.5:1(正文文字)
- 主色、强调色当文字或图标用在卡片上, 主色按钮上的文字: >= 3:1(大字号 / 界面元素)
以前晴空的 #49b1f5 白字按钮只有 2.4:1, 深色模式亮色主色配白字只有 2.1~2.9:1。
*/
const css = fs.readFileSync(path.resolve(__dirname, 'themes.css'), 'utf-8')

// 收集每条规则的选择器和变量
const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => ({
  selectors: selector.replace(/\/\*[\s\S]*?\*\//g, '').split(',').map(s => s.trim()),
  vars: Object.fromEntries([...body.matchAll(/(--[\w-]+):([^;]+);/g)].map(m => [m[1], m[2].replace(/\/\*.*?\*\//g, '').trim()])),
}))

// 只模拟本文件里会出现的几种选择器: :root / :root.dark / [data-style='x'] 组合
function matches(selector, style, dark) {
  if (!selector.startsWith(':root')) {
    return false
  }
  const wantDark = selector.includes('.dark')
  const styleMatch = selector.match(/data-style='(\w+)'/)
  if (wantDark && !dark) {
    return false
  }
  return !styleMatch || styleMatch[1] === style
}

function specificity(selector) {
  return (selector.match(/\.dark/g) || []).length + (selector.match(/\[/g) || []).length
}

function resolve(style, dark) {
  const hits = []
  rules.forEach((rule, order) => {
    for (const s of rule.selectors) {
      if (matches(s, style, dark)) {
        hits.push({ spec: specificity(s), order, vars: rule.vars })
      }
    }
  })
  hits.sort((a, b) => a.spec - b.spec || a.order - b.order)
  return Object.assign({}, ...hits.map(h => h.vars))
}

function parseColor(value, under) {
  let m = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (m) {
    const hex = m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1]
    return [0, 2, 4].map(i => Number.parseInt(hex.slice(i, i + 2), 16))
  }
  m = value.match(/^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/)
  if (m) {
    const alpha = Number(m[4] ?? 1)
    return [1, 2, 3].map((i, k) => Math.round(Number(m[i]) * alpha + under[k] * (1 - alpha)))
  }
  m = value.match(/^(\d+) (\d+) (\d+)$/)
  if (m) {
    return [1, 2, 3].map(i => Number(m[i]))
  }
  throw new Error(`无法解析颜色: ${value}`)
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((c) => {
    const x = c / 255
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const combos = THEME_STYLES.flatMap(({ key }) => [[key, false], [key, true]])

describe.each(combos)('主题 %s (深色: %s)', (style, dark) => {
  const v = resolve(style, dark)
  // 半透明卡片(极光)按落在页面底色上估算; 页面底色是渐变, 取深色 / 浅色兜底
  const under = dark ? [20, 20, 30] : [246, 244, 255]
  const surface = parseColor(v['--c-surface'], under)
  const color = name => parseColor(v[name], surface)

  it('正文和次要文字 >= 4.5:1', () => {
    expect(contrast(color('--c-text'), surface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(color('--c-text-muted'), surface)).toBeGreaterThanOrEqual(4.5)
  })

  // 次要文字也常落在浅底卡片上 (目录、通知列表、表单 placeholder),
  // 之前只按 surface 算, 晴空 / 樱花 / 森林的 muted 在 surface-soft 上只有 4.3~4.5
  it('次要文字在浅底卡片上 >= 4.5:1', () => {
    const soft = parseColor(v['--c-surface-soft'], surface)
    expect(contrast(parseColor(v['--c-text-muted'], soft), soft)).toBeGreaterThanOrEqual(4.5)
  })

  it('主色 / 强调色在卡片上 >= 3:1', () => {
    expect(contrast(color('--c-primary'), surface)).toBeGreaterThanOrEqual(3)
    expect(contrast(color('--c-accent'), surface)).toBeGreaterThanOrEqual(3)
  })

  // 主色大量用作小号文字 (text-primary: 链接、标签、目录高亮、按钮字), 小字要 4.5:1;
  // 浅底卡片 (surface-soft, 如目录、版权框) 也要够
  it('主色当小字用: 在卡片和浅底卡片上 >= 4.5:1', () => {
    const soft = parseColor(v['--c-surface-soft'], surface)
    expect(contrast(color('--c-primary'), surface)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(color('--c-primary'), soft)).toBeGreaterThanOrEqual(4.5)
  })

  it('主色按钮上的小字 >= 4.5:1', () => {
    expect(contrast(color('--c-on-primary'), color('--c-primary'))).toBeGreaterThanOrEqual(4.5)
  })

  it('主色和强调色按钮上的文字 >= 3:1', () => {
    const onPrimary = color('--c-on-primary')
    expect(contrast(onPrimary, color('--c-primary'))).toBeGreaterThanOrEqual(3)
    expect(contrast(onPrimary, color('--c-accent'))).toBeGreaterThanOrEqual(3)
  })

  // 强调色底上都是 10~12px 的小字 (置顶 / 博主 / 未读数), 白字在浅色橙 / 粉底上只有 3~3.2:1;
  // 各风格的 on-accent 是近黑或白, 都要过小字线
  it('强调色底上的小字 >= 4.5:1', () => {
    expect(contrast(color('--c-on-accent'), color('--c-accent'))).toBeGreaterThanOrEqual(4.5)
  })

  // 标签云最小字号 15px, 按正文小字算; 原来几套随机浅色在白底上只有 3~4.2:1
  it('标签云八色在卡片上 >= 4.5:1', () => {
    for (let i = 1; i <= 8; i++) {
      const value = v[`--tag-${i}`]
      expect(value, `--tag-${i} 未定义`).toBeTruthy()
      expect(contrast(parseColor(value, surface), surface), `--tag-${i} = ${value}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

// 主题面板里的色块是 utils/theme.js 手写的, 改了 themes.css 容易忘了同步
it.each(THEME_STYLES.flatMap(t => [[t.key, false, t], [t.key, true, t]]))('%s (深色: %s) 面板色块的主色和 themes.css 一致', (style, dark, item) => {
  const v = resolve(style, dark)
  const hex = `#${v['--c-primary'].trim().split(/\s+/).map(n => Number(n).toString(16).padStart(2, '0')).join('')}`
  expect(item.swatch[dark ? 'dark' : 'light'][1].toLowerCase()).toBe(hex)
})

it('每套风格都在 themes.css 里定义了浅色和深色', () => {
  for (const { key } of THEME_STYLES) {
    if (key === 'sky') {
      continue
    }
    expect(css).toContain(`:root[data-style='${key}']`)
    expect(css).toContain(`:root.dark[data-style='${key}']`)
  }
})
