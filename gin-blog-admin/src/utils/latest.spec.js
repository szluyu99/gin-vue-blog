import { describe, expect, it } from 'vitest'
import { latestOnly } from '@/utils/latest'

describe('latestOnly', () => {
  it('后发起的请求让之前的失效', () => {
    const latest = latestOnly()
    const first = latest()
    expect(first()).toBe(true)
    const second = latest()
    expect(first()).toBe(false)
    expect(second()).toBe(true)
  })

  it('不同实例互不影响', () => {
    const a = latestOnly()
    const b = latestOnly()
    const ra = a()
    b()
    expect(ra()).toBe(true)
  })
})
