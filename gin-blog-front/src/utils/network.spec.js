import { afterEach, describe, expect, it } from 'vitest'

import { shouldSkipPrefetch } from './network'

function setConnection(connection) {
  Object.defineProperty(navigator, 'connection', { configurable: true, value: connection })
}

describe('省流量模式', () => {
  afterEach(() => {
    delete navigator.connection
  })

  it('支持 Network Information API 时按 saveData / 2G 判断', () => {
    setConnection({ saveData: true, effectiveType: '4g' })
    expect(shouldSkipPrefetch()).toBe(true)

    setConnection({ saveData: false, effectiveType: '2g' })
    expect(shouldSkipPrefetch()).toBe(true)

    setConnection({ saveData: false, effectiveType: 'slow-2g' })
    expect(shouldSkipPrefetch()).toBe(true)

    setConnection({ saveData: false, effectiveType: '4g' })
    expect(shouldSkipPrefetch()).toBe(false)
  })

  // Safari 等没有该 API, 不能因为拿不到就全部不预取
  it('不支持时正常预取', () => {
    expect(shouldSkipPrefetch()).toBe(false)
  })
})
