import { describe, expect, it, vi } from 'vitest'

import { reloadOnChunkError } from '@/utils/chunk-reload'
import { lazyComponent } from './lazy-component'

// 直接拿到传入 defineAsyncComponent 的 loader, 免得挂载组件
vi.mock('vue', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, defineAsyncComponent: loader => loader }
})
vi.mock('@/utils/chunk-reload', () => ({ reloadOnChunkError: vi.fn() }))

describe('按需组件的 chunk 加载失败', () => {
  it('加载失败时交给 chunk 错误处理并继续抛出', async () => {
    const err = new Error('Failed to fetch dynamically imported module: /assets/LoginModal-abc.js')
    const loader = lazyComponent(() => Promise.reject(err))

    await expect(loader()).rejects.toBe(err)
    expect(reloadOnChunkError).toHaveBeenCalledWith(err)
  })

  it('加载成功时原样返回组件', async () => {
    const component = { name: 'Demo' }
    const loader = lazyComponent(() => Promise.resolve(component))

    await expect(loader()).resolves.toBe(component)
    expect(reloadOnChunkError).not.toHaveBeenCalled()
  })
})
