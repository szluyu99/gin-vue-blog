import { describe, expect, it } from 'vitest'

import { isCapsLockOn } from './capsLock'

describe('isCapsLockOn', () => {
  it('大写锁定打开时返回 true', () => {
    const event = { getModifierState: key => key === 'CapsLock' }
    expect(isCapsLockOn(event)).toBe(true)
  })

  it('大写锁定关闭时返回 false', () => {
    const event = { getModifierState: () => false }
    expect(isCapsLockOn(event)).toBe(false)
  })

  // 老浏览器 / 合成事件可能没有 getModifierState
  it('取不到状态时不报错', () => {
    expect(isCapsLockOn({})).toBe(false)
    expect(isCapsLockOn(null)).toBe(false)
    expect(isCapsLockOn(undefined)).toBe(false)
  })
})
