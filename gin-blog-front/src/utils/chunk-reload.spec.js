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

  // 站点数据被禁用时 sessionStorage 写不进去。只靠存储里的时间戳会变成
  // 「每次 chunk 失败都刷新」的死循环, 必须有内存兜底继续限流
  it('站点数据被禁用时仍能识别并限流, 不会每次错误都刷新', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage')
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })
    try {
      vi.resetModules()
      const { reloadOnChunkError: reloadWithBrokenStorage } = await import('./chunk-reload')
      const reload = vi.fn()
      const err = new Error('Failed to fetch dynamically imported module: /assets/a.js')

      expect(reloadWithBrokenStorage(err, 1000, reload)).toBe(true)
      expect(reloadWithBrokenStorage(err, 5000, reload)).toBe(false)
      expect(reload).toHaveBeenCalledTimes(1)
    }
    finally {
      if (original) {
        Object.defineProperty(window, 'sessionStorage', original)
      }
      else {
        delete window.sessionStorage
      }
    }
  })
})
