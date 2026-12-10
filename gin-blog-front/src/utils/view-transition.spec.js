import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { installViewTransitions } from './view-transition'

function makeRouter(path = '/') {
  return {
    currentRoute: { value: { path } },
    push: vi.fn().mockResolvedValue(undefined),
    replace: vi.fn().mockResolvedValue(undefined),
  }
}

describe('installViewTransitions', () => {
  beforeEach(() => {
    document.documentElement.dataset.effects = 'on'
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }))
  })

  afterEach(() => {
    delete document.startViewTransition
    delete document.documentElement.dataset.effects
    vi.unstubAllGlobals()
  })

  it('浏览器不支持时保持原样', () => {
    const router = makeRouter()
    const push = router.push

    expect(installViewTransitions(router)).toBe(false)
    expect(router.push).toBe(push)
  })

  it('路径变化时用 View Transition 包住导航', async () => {
    const calls = []
    document.startViewTransition = vi.fn((cb) => {
      calls.push(cb)
      return { updateCallbackDone: cb() }
    })
    const router = makeRouter('/home')
    const originalPush = router.push

    expect(installViewTransitions(router)).toBe(true)
    await router.push('/article/1')

    expect(calls).toHaveLength(1)
    expect(router.push).not.toBe(originalPush)
    expect(originalPush).toHaveBeenCalledWith('/article/1')
  })

  it('同页 query 变化、关掉特效、减少动效都不做转场', async () => {
    const start = vi.fn(cb => ({ updateCallbackDone: cb() }))
    document.startViewTransition = start
    const router = makeRouter('/search')

    installViewTransitions(router)
    await router.replace({ path: '/search', query: { page: '2' } })
    expect(start).not.toHaveBeenCalled()

    document.documentElement.dataset.effects = 'off'
    await router.push('/article/1')
    expect(start).not.toHaveBeenCalled()

    document.documentElement.dataset.effects = 'on'
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }))
    await router.push('/article/2')
    expect(start).not.toHaveBeenCalled()
  })
})
