import { afterEach, describe, expect, it, vi } from 'vitest'

import { sanitizePersistedLogin } from './legacy-storage'

const KEY = 'gvb_blog_user'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('清理旧的登录态存储', () => {
  it('只保留白名单字段, 老 token 被删掉', () => {
    localStorage.setItem(KEY, JSON.stringify({ token: 'old-jwt', lastUsername: 'me', loggedIn: true }))

    sanitizePersistedLogin(KEY, ['loggedIn', 'lastUsername'])

    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ loggedIn: true, lastUsername: 'me' })
  })

  it('已经是新格式时原样保留', () => {
    localStorage.setItem(KEY, JSON.stringify({ loggedIn: true }))
    sanitizePersistedLogin(KEY, ['loggedIn', 'lastUsername'])
    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ loggedIn: true })
  })

  it('坏数据直接移除, 不抛错', () => {
    localStorage.setItem(KEY, '{not json')
    expect(() => sanitizePersistedLogin(KEY, ['loggedIn'])).not.toThrow()
    expect(localStorage.getItem(KEY)).toBeNull()

    localStorage.setItem(KEY, JSON.stringify(['a']))
    sanitizePersistedLogin(KEY, ['loggedIn'])
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('没有数据时什么都不做', () => {
    sanitizePersistedLogin('missing', ['loggedIn'])
    expect(localStorage.getItem('missing')).toBeNull()
  })

  // 浏览器禁用站点数据时 getItem 直接抛 SecurityError; 这一步在 app.mount
  // 之前跑, 不吞掉会让整个启动链变成未处理的 rejection, 页面白屏
  it('localStorage 不可用时安静跳过, 不影响启动', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })

    expect(() => sanitizePersistedLogin(KEY, ['loggedIn'])).not.toThrow()
  })

  it('写入被拒绝时也不抛错', () => {
    localStorage.setItem(KEY, JSON.stringify({ token: 'x', loggedIn: true }))
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })

    expect(() => sanitizePersistedLogin(KEY, ['loggedIn'])).not.toThrow()
  })
})
