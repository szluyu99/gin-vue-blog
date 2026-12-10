import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// 打印样式只有 @media print 里的规则, 单测跑不到渲染层, 这里守住几件
// 删掉就会让纸面不可用的事: 深色主题换回浅色、外围骨架隐藏、抬头上场。
const css = readFileSync(resolve(__dirname, 'print.css'), 'utf8')

describe('打印样式', () => {
  it('规则都包在 @media print 里, 不影响屏幕', () => {
    expect(css).toContain('@media print {')
    // .print-only 的默认隐藏必须在媒体查询外(屏幕上看不到)
    const outside = css.slice(0, css.indexOf('@media print'))
    expect(outside).toContain('.print-only')
    expect(outside).toMatch(/\.print-only\s*\{\s*display:\s*none/)
  })

  it('深色主题打印时换回深色字 / 白底', () => {
    expect(css).toContain('--c-text: #111 !important')
    expect(css).toContain('--c-surface: #fff !important')
    expect(css).toContain('--tw-prose-body: #111 !important')
  })

  it('隐藏导航、底栏、悬浮工具和文章横幅', () => {
    for (const selector of ['header', 'footer', 'nav', '.side-tools', '.ambient-layer', '.desk-pet', '.banner-scene', '.article-sidebar']) {
      expect(css).toContain(selector)
    }
    expect(css).toMatch(/header,[\s\S]*display:\s*none !important/)
  })

  it('打印时显示抬头, 正文不再为横幅留出 380px', () => {
    expect(css).toMatch(/\.print-only\s*\{\s*display:\s*block/)
    expect(css).toMatch(/\.article-main\s*\{\s*margin-top:\s*0 !important/)
  })

  it('代码块 / 表格尽量不被分页切断', () => {
    expect(css).toContain('break-inside: avoid')
    expect(css).toContain('break-after: avoid')
  })
})
