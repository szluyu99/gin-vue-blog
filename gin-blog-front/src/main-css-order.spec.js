import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// 重置样式里有 button,[type=button]{background-color:transparent}, 和 .the-button 同优先级,
// 后加载的赢。原来 reset 放在最后, 评论「提交」等按钮被清成透明底 (浅色下白字白底看不见)。
describe('入口样式顺序', () => {
  const src = readFileSync(resolve(__dirname, 'main.js'), 'utf-8')
  const at = name => src.indexOf(`import '${name}'`)

  it('reset 在所有自定义样式之前', () => {
    const reset = at('@unocss/reset/tailwind.css')
    expect(reset).toBeGreaterThan(-1)
    for (const css of ['./styles/themes.css', './styles/index.css', './styles/common.css', 'uno.css']) {
      expect(at(css), css).toBeGreaterThan(reset)
    }
  })
})
