import { describe, expect, it } from 'vitest'

import { relativeTime } from './relative-time'

const NOW = new Date('2026-12-12T12:00:00+08:00').getTime()

function ago(ms) {
  return new Date(NOW - ms).toISOString()
}

describe('相对时间', () => {
  it('一分钟内显示刚刚, 之后按分钟 / 小时递减', () => {
    expect(relativeTime(ago(10_000), NOW)).toBe('刚刚')
    expect(relativeTime(ago(5 * 60_000), NOW)).toBe('5 分钟前')
    expect(relativeTime(ago(3 * 60 * 60_000), NOW)).toBe('3 小时前')
  })

  it('昨天和一周内按天显示', () => {
    expect(relativeTime(ago(26 * 60 * 60_000), NOW)).toBe('昨天')
    expect(relativeTime(ago(4 * 24 * 60 * 60_000), NOW)).toBe('4 天前')
  })

  it('一周以前显示日期, 跨年带上年份', () => {
    expect(relativeTime(ago(20 * 24 * 60 * 60_000), NOW)).toBe('11-22')
    expect(relativeTime('2025-03-05T10:00:00+08:00', NOW)).toBe('2025-03-05')
  })

  // 客户端时钟慢于服务器时不能冒出「-3 分钟前」
  it('未来时间当成刚刚, 非法时间返回空串', () => {
    expect(relativeTime(new Date(NOW + 60_000).toISOString(), NOW)).toBe('刚刚')
    expect(relativeTime('not-a-date', NOW)).toBe('')
    expect(relativeTime('', NOW)).toBe('')
  })
})
