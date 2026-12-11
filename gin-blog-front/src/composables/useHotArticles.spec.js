import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'

import { resetHotArticlesCache, useHotArticles } from './useHotArticles'

vi.mock('@/api', () => ({
  default: { getHotArticles: vi.fn() },
}))

const hotList = [
  { id: 3, title: '三十次', view_count: 30 },
  { id: 1, title: '十次', view_count: 10 },
]

beforeEach(() => {
  resetHotArticlesCache()
  api.getHotArticles.mockReset().mockResolvedValue({ code: 0, data: hotList })
})

describe('热门文章', () => {
  it('拉取榜单并保留接口顺序', async () => {
    const { list, load } = useHotArticles()
    await load()

    expect(list.value.map(item => item.id)).toEqual([3, 1])
    expect(api.getHotArticles).toHaveBeenCalledWith({ limit: 5 })
  })

  it('两个页面实例共用一次请求', async () => {
    const first = useHotArticles()
    const second = useHotArticles()
    await first.load()
    await second.load()

    expect(api.getHotArticles).toHaveBeenCalledTimes(1)
    expect(first.list.value).toHaveLength(2)
    expect(second.list.value).toHaveLength(2)
  })

  it('同一个实例重复 load 不再请求', async () => {
    const { load } = useHotArticles()
    await load()
    await load()
    expect(api.getHotArticles).toHaveBeenCalledTimes(1)
  })

  it('失败不缓存, 下次还能再试', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    api.getHotArticles.mockRejectedValueOnce(new Error('boom'))
    const { list, load } = useHotArticles()

    await load()
    expect(list.value).toEqual([])

    await load()
    expect(api.getHotArticles).toHaveBeenCalledTimes(2)
    expect(list.value.map(item => item.id)).toEqual([3, 1])
  })
})
