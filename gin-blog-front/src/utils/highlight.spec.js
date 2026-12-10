import { beforeEach, describe, expect, it, vi } from 'vitest'

import { hasCodeBlock, highlightCodeBlocks } from './highlight'

const highlightElement = vi.hoisted(() => vi.fn())
const registerLanguage = vi.hoisted(() => vi.fn())

vi.mock('highlight.js/lib/core', () => ({
  default: { registerLanguage, highlightElement },
}))
vi.mock('highlight.js/lib/languages/bash', () => ({ default: { name: 'bash' } }))
vi.mock('highlight.js/lib/languages/go', () => ({ default: { name: 'go' } }))
vi.mock('highlight.js/lib/languages/javascript', () => ({ default: { name: 'javascript' } }))
vi.mock('highlight.js/lib/languages/json', () => ({ default: { name: 'json' } }))

beforeEach(() => {
  document.body.innerHTML = ''
  highlightElement.mockClear()
  registerLanguage.mockClear()
})

describe('代码高亮按需加载', () => {
  it('没有代码块时什么都不高亮', async () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>纯文字</p><pre>没有 code 子元素</pre>'

    expect(hasCodeBlock(root)).toBe(false)
    await highlightCodeBlocks(root)
    await highlightCodeBlocks(null)
    expect(highlightElement).not.toHaveBeenCalled()
  })

  it('有代码块时逐块高亮, 语言包只注册一次', async () => {
    const root = document.createElement('div')
    root.innerHTML = '<pre><code>fmt.Println()</code></pre><pre><code>{}</code></pre>'

    expect(hasCodeBlock(root)).toBe(true)
    await highlightCodeBlocks(root)
    expect(highlightElement).toHaveBeenCalledTimes(2)
    expect(registerLanguage).toHaveBeenCalledTimes(4)

    // 第二次直接用缓存, 不再重复注册; 新出现的代码块照样高亮
    await highlightCodeBlocks(root)
    expect(registerLanguage).toHaveBeenCalledTimes(4)
    expect(highlightElement).toHaveBeenCalledTimes(4)
  })
})
