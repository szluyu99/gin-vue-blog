import { beforeEach, describe, expect, it, vi } from 'vitest'

import { isChunkLoadError, reloadOnChunkError } from './chunk-reload'

describe('chunk 加载失败', () => {
  beforeEach(() => sessionStorage.clear())

  it('识别各类 chunk 加载失败的报错', () => {
    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module: /assets/a.js'))).toBe(true)
    // Firefox 的文案: TypeError: error loading dynamically imported module: ...
    expect(isChunkLoadError(new Error('error loading dynamically imported module: https://blog.example.com/assets/a.js'))).toBe(true)
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new Error('Loading chunk 12 failed'))).toBe(true)
    expect(isChunkLoadError(new Error('Network Error'))).toBe(false)
    expect(isChunkLoadError(null)).toBe(false)
  })

  // 部署后旧标签页的 chunk 已不存在, 刷新一次就能恢复
  it('chunk 错误触发一次刷新, 10 秒内不重复刷新', () => {
    const reload = vi.fn()
    const err = new Error('Failed to fetch dynamically imported module: /assets/a.js')

    expect(reloadOnChunkError(err, 1000, reload)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    // 刷新后仍失败时不能无限刷新
    expect(reloadOnChunkError(err, 5000, reload)).toBe(false)
    expect(reloadOnChunkError(err, 12000, reload)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('普通路由错误不刷新', () => {
    const reload = vi.fn()
    expect(reloadOnChunkError(new Error('boom'), 1000, reload)).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })
})
