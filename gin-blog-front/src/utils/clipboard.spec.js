import { beforeEach, describe, expect, it, vi } from 'vitest'

import { copyText } from './clipboard'

function mockClipboard(writeText) {
  Object.defineProperty(navigator, 'clipboard', {
    value: writeText ? { writeText } : undefined,
    configurable: true,
    writable: true,
  })
}

// 兜底路径用的 textarea: 拿到它才能断言写进去的内容, 以及用完是否删掉
function spyTextarea(copied) {
  const original = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tag) => {
    const el = original(tag)
    if (tag === 'textarea') {
      copied.push(el)
    }
    return el
  })
}

describe('copyText', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    Reflect.deleteProperty(document, 'execCommand')
  })

  it('优先走 clipboard API', async () => {
    const writeText = vi.fn().mockResolvedValue()
    mockClipboard(writeText)

    await copyText('https://example.com/post')

    expect(writeText).toHaveBeenCalledWith('https://example.com/post')
    // 能直接写就不该再创建 textarea
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('非安全上下文没有 clipboard API 时退回 execCommand', async () => {
    mockClipboard(undefined)
    const copied = []
    spyTextarea(copied)
    const exec = vi.fn().mockReturnValue(true)
    document.execCommand = exec

    await copyText('https://example.com/post')

    expect(exec).toHaveBeenCalledWith('copy')
    expect(copied).toHaveLength(1)
    expect(copied[0].value).toBe('https://example.com/post')
    // 用完必须从 DOM 删掉, 不能留下隐藏节点
    expect(copied[0].isConnected).toBe(false)
  })

  // 页面没聚焦 / 被权限策略拒掉时 clipboard 会 reject, 这时仍要能复制
  it('clipboard API 报错时退回 execCommand', async () => {
    mockClipboard(vi.fn().mockRejectedValue(new Error('NotAllowedError')))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const exec = vi.fn().mockReturnValue(true)
    document.execCommand = exec

    await copyText('hello')

    expect(exec).toHaveBeenCalledWith('copy')
    expect(warn).toHaveBeenCalled()
  })

  it('两条路都不行时 reject, 调用方据此提示手动复制', async () => {
    mockClipboard(undefined)

    await expect(copyText('hello')).rejects.toThrow()
    // 失败路径也要清理 textarea
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('null / undefined 复制成空串而不是 "null"', async () => {
    const writeText = vi.fn().mockResolvedValue()
    mockClipboard(writeText)

    await copyText(null)
    await copyText(undefined)

    expect(writeText).toHaveBeenNthCalledWith(1, '')
    expect(writeText).toHaveBeenNthCalledWith(2, '')
  })
})
