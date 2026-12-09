import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { safeLocalStorage, safeSessionStorage } from './safe-storage'

// 记录被临时替换的 storage 描述符, 用完恢复, 避免污染其他用例
const backup = {}

function breakStorage(name, error) {
  backup[name] = Object.getOwnPropertyDescriptor(window, name)
  Object.defineProperty(window, name, {
    configurable: true,
    get() {
      throw error
    },
  })
}

function restoreStorage(name) {
  const original = backup[name]
  if (!original) {
    return
  }
  Object.defineProperty(window, name, original)
  delete backup[name]
}

afterEach(() => {
  restoreStorage('localStorage')
  restoreStorage('sessionStorage')
})

describe('safe storage', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it('正常时和原生存储行为一致', () => {
    safeLocalStorage.setItem('a', '1')
    expect(safeLocalStorage.getItem('a')).toBe('1')
    safeLocalStorage.removeItem('a')
    expect(safeLocalStorage.getItem('a')).toBeNull()

    safeSessionStorage.setItem('b', '2')
    expect(safeSessionStorage.getItem('b')).toBe('2')
    safeSessionStorage.removeItem('b')
    expect(safeSessionStorage.getItem('b')).toBeNull()
  })

  // Chrome 开启「阻止所有 Cookie 和网站数据」、sandbox iframe 里,
  // 取 window.localStorage 本身就会抛 SecurityError
  it('站点数据被禁用时读返回 null, 写删都不抛错', () => {
    breakStorage('localStorage', new DOMException('The operation is insecure.', 'SecurityError'))
    breakStorage('sessionStorage', new DOMException('The operation is insecure.', 'SecurityError'))

    expect(safeLocalStorage.getItem('a')).toBeNull()
    expect(() => safeLocalStorage.setItem('a', '1')).not.toThrow()
    expect(() => safeLocalStorage.removeItem('a')).not.toThrow()

    expect(safeSessionStorage.getItem('a')).toBeNull()
    expect(() => safeSessionStorage.setItem('a', '1')).not.toThrow()
    expect(() => safeSessionStorage.removeItem('a')).not.toThrow()
  })

  // 配额写满时 setItem 抛 QuotaExceededError, 读取仍然正常
  it('写入超配额只影响持久化, 不抛错', () => {
    const quota = new DOMException('quota', 'QuotaExceededError')
    const original = window.localStorage
    backup.localStorage = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        return {
          getItem: key => original.getItem(key),
          setItem() {
            throw quota
          },
          removeItem: key => original.removeItem(key),
        }
      },
    })

    expect(() => safeLocalStorage.setItem('a', '1')).not.toThrow()
    expect(safeLocalStorage.getItem('a')).toBeNull()
  })
})
