import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
vi.mock('highlight.js/lib/languages/python', () => ({ default: { name: 'python' } }))
vi.mock('highlight.js/lib/languages/sql', () => ({ default: { name: 'sql' } }))
vi.mock('highlight.js/lib/languages/typescript', () => ({ default: { name: 'typescript' } }))
vi.mock('highlight.js/lib/languages/yaml', () => ({ default: { name: 'yaml' } }))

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
    expect(registerLanguage).toHaveBeenCalledTimes(8)
    // 常用语言都要注册: 技术博客里 Python / TS / SQL / YAML 很常见
    expect(registerLanguage.mock.calls.map(([name]) => name)).toEqual(
      expect.arrayContaining(['bash', 'go', 'javascript', 'json', 'python', 'sql', 'typescript', 'yaml']),
    )

    // 第二次直接用缓存, 不再重复注册; 新出现的代码块照样高亮
    await highlightCodeBlocks(root)
    expect(registerLanguage).toHaveBeenCalledTimes(8)
    expect(highlightElement).toHaveBeenCalledTimes(4)
  })
})

describe('代码块复制按钮', () => {
  afterEach(() => {
    delete navigator.clipboard
    delete document.execCommand
    vi.useRealTimers()
  })

  function stubClipboard(writeText) {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  }

  async function mountCode(html = '<pre><code class="language-go">fmt.Println()</code></pre>') {
    const root = document.createElement('div')
    root.innerHTML = html
    await highlightCodeBlocks(root)
    return root
  }

  it('包一层定位容器, 显示语言标签和复制按钮', async () => {
    const root = await mountCode()

    const wrapper = root.querySelector('.code-block')
    expect(wrapper).toBeTruthy()
    expect(wrapper.querySelector('pre code').textContent).toBe('fmt.Println()')
    expect(root.querySelector('.code-lang').textContent).toBe('go')
    const button = root.querySelector('.code-copy')
    expect(button.tagName).toBe('BUTTON')
    expect(button.getAttribute('aria-label')).toBe('复制代码')
  })

  // 手机上看长行代码要横着拖, 给一个按块生效的换行开关
  it('换行开关按块切换自动换行', async () => {
    const root = await mountCode()
    const wrap = root.querySelector('.code-wrap')
    const wrapper = root.querySelector('.code-block')

    expect(wrap.textContent).toBe('换行')
    expect(wrap.getAttribute('aria-pressed')).toBe('false')
    wrap.click()
    expect(wrapper.classList.contains('is-wrapped')).toBe(true)
    expect(wrap.getAttribute('aria-pressed')).toBe('true')
    expect(wrap.textContent).toBe('不换行')

    wrap.click()
    expect(wrapper.classList.contains('is-wrapped')).toBe(false)
    expect(wrap.textContent).toBe('换行')
  })

  it('没有写语言的代码块只给复制按钮, 不瞎猜标签', async () => {
    const root = await mountCode('<pre><code>plain</code></pre>')
    expect(root.querySelector('.code-lang')).toBeNull()
    expect(root.querySelector('.code-copy')).toBeTruthy()
  })

  it('点击后把代码原文写进剪贴板, 并给出已复制反馈', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue()
    stubClipboard(writeText)
    const root = await mountCode()
    const button = root.querySelector('.code-copy')

    button.click()
    await vi.advanceTimersByTimeAsync(0)

    expect(writeText).toHaveBeenCalledWith('fmt.Println()')
    expect(button.textContent).toBe('已复制')

    // 反馈过一会儿自己恢复, 下次还能再复制
    await vi.advanceTimersByTimeAsync(2000)
    expect(button.textContent).toBe('复制')
    expect(button.dataset.copied).toBeUndefined()
  })

  it('剪贴板不可用时走 execCommand 兜底', async () => {
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand
    const root = await mountCode()
    const button = root.querySelector('.code-copy')

    button.click()
    await Promise.resolve()
    await Promise.resolve()

    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(button.textContent).toBe('已复制')
  })

  it('重复高亮不会叠出第二套按钮', async () => {
    const root = await mountCode()
    await highlightCodeBlocks(root)

    expect(root.querySelectorAll('.code-block')).toHaveLength(1)
    expect(root.querySelectorAll('.code-copy')).toHaveLength(1)
    expect(root.querySelectorAll('.code-lang')).toHaveLength(1)
  })
})
