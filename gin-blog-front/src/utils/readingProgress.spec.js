import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clearPosition, isResumable, loadPosition, READ_MAX, READ_MIN, savePosition } from './readingProgress'

describe('阅读位置记忆', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('只有 8% 到 95% 之间才值得提示', () => {
    expect(isResumable(8)).toBe(true)
    expect(isResumable(94)).toBe(true)
    expect(isResumable(7)).toBe(false)
    expect(isResumable(95)).toBe(false)
    expect(isResumable(Number.NaN)).toBe(false)
    expect(READ_MIN).toBe(8)
    expect(READ_MAX).toBe(95)
  })

  it('存进去取出来是同一个整数百分比', () => {
    savePosition(3, 42.4)
    expect(loadPosition(3)).toBe(42)
    expect(loadPosition(4)).toBeNull()
  })

  it('读完或几乎没读会把记录清掉', () => {
    savePosition(3, 50)
    savePosition(3, 96)
    expect(loadPosition(3)).toBeNull()

    savePosition(3, 50)
    savePosition(3, 3)
    expect(loadPosition(3)).toBeNull()
  })

  it('坏数据和存储被禁用都不抛异常', () => {
    localStorage.setItem('blog-read-9', 'abc')
    expect(loadPosition(9)).toBeNull()
    expect(() => clearPosition(9)).not.toThrow()

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    expect(loadPosition(1)).toBeNull()
    vi.restoreAllMocks()

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(() => savePosition(1, 50)).not.toThrow()
  })
})
