import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/*
press 风格为了让第一屏露出第一篇文章, 把 .hero-height 压到 74vh。
留言板这类整屏页面用 .hero-full 显式退出压矮 —— 两处规则分别在不同的
CSS 文件里, 只改一处很容易被下一个人「顺手统一」掉, 这里把约束钉住。
*/
const common = fs.readFileSync(path.resolve(__dirname, 'common.css'), 'utf-8')
const themes = fs.readFileSync(path.resolve(__dirname, 'themes.css'), 'utf-8')

function rule(css, selector) {
  const start = css.indexOf(selector)
  if (start === -1) {
    return ''
  }
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return css.slice(open + 1, close)
}

describe('整屏页面的封面高度', () => {
  it('hero-height 默认是整屏(100svh)', () => {
    expect(rule(common, '.hero-height {')).toContain('height: 100svh')
  })

  it('press 风格把 hero-height 压矮', () => {
    expect(rule(themes, ':root[data-style=\'press\'] .hero-height {')).toContain('74svh')
  })

  // 选择器同时命中 .hero-height 和 .hero-full: 110(两个类) > 20(一个类 + 属性),
  // 不需要 !important 也能盖过 press 的压矮规则
  it('hero-full 在 press 风格下恢复整屏', () => {
    const body = rule(common, ':root[data-style=\'press\'] .hero-height.hero-full {')
    expect(body).toContain('height: 100svh')
    expect(body).toContain('height: 100vh')
  })
})
