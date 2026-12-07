import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { addHistory, clearHistory, loadHistory, pushHistory, SEARCH_HISTORY_KEY, SEARCH_HISTORY_MAX } from './searchHistory'

describe('搜索历史', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('新词放最前, 重复的词挪位置而不是再来一条', () => {
    expect(pushHistory([], ' vue ')).toEqual(['vue'])
    expect(pushHistory(['vue', 'gin'], 'gin')).toEqual(['gin', 'vue'])
    expect(pushHistory(['vue'], '')).toEqual(['vue'])
    expect(pushHistory(['vue'], '   ')).toEqual(['vue'])
  })

  it('最多保留 8 条, 超出丢掉最老的', () => {
    let list = []
    for (let i = 1; i <= 12; i++)
      list = pushHistory(list, `关键词${i}`)
    expect(list).toHaveLength(SEARCH_HISTORY_MAX)
    expect(list[0]).toBe('关键词12')
    expect(list).not.toContain('关键词4')
  })

  it('写进本地存储再读回来; 坏数据当作没有历史', () => {
    addHistory('vue')
    addHistory('gin')
    expect(loadHistory()).toEqual(['gin', 'vue'])

    localStorage.setItem(SEARCH_HISTORY_KEY, '{bad')
    expect(loadHistory()).toEqual([])
    localStorage.setItem(SEARCH_HISTORY_KEY, '{"a":1}')
    expect(loadHistory()).toEqual([])
  })

  it('清空后读不到, 存储被禁用时也不报错', () => {
    addHistory('vue')
    clearHistory()
    expect(loadHistory()).toEqual([])

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    expect(loadHistory()).toEqual([])
    vi.restoreAllMocks()

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(() => addHistory('vue')).not.toThrow()
  })
})
