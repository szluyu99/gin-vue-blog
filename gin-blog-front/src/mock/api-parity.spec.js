import { describe, expect, it, vi } from 'vitest'

import api from '@/api'

import { matchMockRoute } from './index.js'

// 记录 api.js 发出的请求; 返回成功, 不关心业务数据
const { calls } = vi.hoisted(() => ({ calls: [] }))

vi.mock('@/utils/http', () => {
  function record(method, base, url) {
    // 与 mockAdapter 的路径计算保持一致: baseURL + url, 去掉 /api 前缀
    calls.push({ method, path: `${base}${url}`.replace(/^\/api/, '').split('?')[0] })
    return Promise.resolve({ code: 0, data: null })
  }
  function makeClient(base) {
    return {
      get: url => record('GET', base, url),
      post: url => record('POST', base, url),
      put: url => record('PUT', base, url),
      delete: url => record('DELETE', base, url),
    }
  }
  return {
    baseRequest: makeClient('/api'),
    request: makeClient('/api/front'),
  }
})

// 万能参数: 拼进 URL 时变成 "1", 当对象展开也不会报错
const arg = { toString: () => '1', valueOf: () => '1', [Symbol.toPrimitive]: () => '1' }

// 回归: 演示站的 mock 路由是手写的, 漏一条只有真点到那个功能才会 404
// (「我的评论」就漏过)。这里逐个调用 api.js 的接口, 校验路由表都能匹配
describe('mock 路由与 api.js 保持一致', () => {
  it('api.js 的每个接口都有对应的 mock 路由', async () => {
    const missing = []
    for (const [name, fn] of Object.entries(api)) {
      calls.length = 0
      await fn(arg)
      expect(calls.length, `${name} 应该只发一个请求`).toBe(1)
      const { method, path } = calls[0]
      expect(path, `${name} 的路径里不应出现 undefined`).not.toContain('undefined')
      if (!matchMockRoute(method, path)) {
        missing.push(`${name}: ${method} ${path}`)
      }
    }
    expect(missing).toEqual([])
  })
})
