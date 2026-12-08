import { afterEach, describe, expect, it, vi } from 'vitest'

import { prefersReducedMotion, scrollBehavior } from './motion'

describe('减少动态效果', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('没有 matchMedia 的环境按不减少处理', () => {
    vi.stubGlobal('matchMedia', undefined)

    expect(prefersReducedMotion()).toBe(false)
    expect(scrollBehavior()).toBe('smooth')
  })

  it('系统没有开启减少动态效果时平滑滚动', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }))

    expect(scrollBehavior()).toBe('smooth')
  })

  it('系统开启减少动态效果时直接跳转', () => {
    const matchMedia = vi.fn().mockReturnValue({ matches: true })
    vi.stubGlobal('matchMedia', matchMedia)

    expect(prefersReducedMotion()).toBe(true)
    expect(scrollBehavior()).toBe('auto')
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
  })
})
