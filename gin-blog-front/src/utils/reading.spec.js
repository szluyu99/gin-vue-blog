import { describe, expect, it } from 'vitest'

import { readingMinutes } from './reading'

describe('readingMinutes', () => {
  it('空内容也按 1 分钟算, 不显示 0', () => {
    expect(readingMinutes('')).toBe(1)
    expect(readingMinutes(null)).toBe(1)
    expect(readingMinutes(undefined)).toBe(1)
  })

  it('按去掉标签后的字数估算, 不足 400 字算 1 分钟', () => {
    expect(readingMinutes('短')).toBe(1)
    expect(readingMinutes(`<p>${'字'.repeat(400)}</p>`)).toBe(1)
    expect(readingMinutes(`<p>${'字'.repeat(401)}</p>`)).toBe(2)
    expect(readingMinutes(`<p>${'字'.repeat(800)}</p>`)).toBe(2)
  })

  it('标签和实体本身不计入字数', () => {
    const tagOnly = `<p><span class="x"></span></p>`.repeat(100)
    expect(readingMinutes(tagOnly)).toBe(1)
    // &nbsp; 换成空格, 也不该把 400 字推到 2 分钟
    expect(readingMinutes(`<p>${'字'.repeat(396)}${'&nbsp;'.repeat(20)}</p>`)).toBe(1)
  })
})
