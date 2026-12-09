import { afterEach, describe, expect, it } from 'vitest'

import { dropLegacyRememberedPassword, sanitizePersistedLogin } from './legacy-storage'
import { getLocal, setLocal } from './local'

const KEY = 'gvb_admin_auth'

afterEach(() => window.localStorage.clear())

describe('清理旧的登录态存储', () => {
  it('只保留白名单字段, 老 token 被删掉', () => {
    localStorage.setItem(KEY, JSON.stringify({ token: 'old-jwt', loggedIn: true }))

    sanitizePersistedLogin(KEY, ['loggedIn'])

    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ loggedIn: true })
  })

  it('坏数据直接移除', () => {
    localStorage.setItem(KEY, '{not json')
    sanitizePersistedLogin(KEY, ['loggedIn'])
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('「记住我」里的明文密码被清掉, 用户名保留', () => {
    setLocal('loginInfo', { username: 'admin', password: '123456' })

    dropLegacyRememberedPassword()

    expect(getLocal('loginInfo')).toEqual({ username: 'admin' })
  })

  it('只有密码没有用户名时整个键删掉', () => {
    setLocal('loginInfo', { password: '123456' })

    dropLegacyRememberedPassword()

    expect(getLocal('loginInfo')).toBeNull()
  })

  it('新格式(只有用户名)不动', () => {
    setLocal('loginInfo', { username: 'admin' })
    dropLegacyRememberedPassword()
    expect(getLocal('loginInfo')).toEqual({ username: 'admin' })
  })

  // main.js 在 mount 之前调用这两个清理; 读 localStorage 抛错会让 app 起不来
  it('站点数据被禁用时启动清理不抛错', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })
    try {
      expect(() => sanitizePersistedLogin(KEY, ['loggedIn'])).not.toThrow()
      expect(() => dropLegacyRememberedPassword()).not.toThrow()
    }
    finally {
      if (original) {
        Object.defineProperty(window, 'localStorage', original)
      }
      else {
        delete window.localStorage
      }
    }
  })
})
