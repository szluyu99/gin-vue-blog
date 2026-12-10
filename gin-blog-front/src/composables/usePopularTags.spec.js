import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'

import { resetPopularTagsCache, usePopularTags } from './usePopularTags'

vi.mock('@/api', () => ({
  default: { getTags: vi.fn() },
}))

const tags = [
  { id: 1, name: 'Go', article_count: 3 },
  { id: 2, name: 'Vue', article_count: 9 },
  { id: 3, name: '空标签', article_count: 0 },
  { id: 4, name: 'Gin', article_count: 5 },
]

beforeEach(() => {
  resetPopularTagsCache()
  api.getTags.mockReset().mockResolvedValue({ code: 0, data: tags })
})

describe('热门标签', () => {
  it('按文章数倒序, 过滤空标签, 只留前 limit 个', async () => {
    const { tags: list, load } = usePopularTags(2)
    await load()

    expect(list.value.map(t => t.name)).toEqual(['Vue', 'Gin'])
  })

  it('搜索页和弹窗共用一次请求', async () => {
    const page = usePopularTags(12)
    const modal = usePopularTags(8)
    await page.load()
    await modal.load()

    expect(api.getTags).toHaveBeenCalledTimes(1)
    expect(page.tags.value).toHaveLength(3)
    expect(modal.tags.value).toHaveLength(3)
  })

  it('同一个实例重复 load 不再请求', async () => {
    const { load } = usePopularTags()
    await load()
    await load()
    expect(api.getTags).toHaveBeenCalledTimes(1)
  })

  it('失败不缓存, 下次还能再试', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    api.getTags.mockRejectedValueOnce(new Error('boom'))
    const { tags: list, load } = usePopularTags(2)

    await load()
    expect(list.value).toEqual([])

    await load()
    expect(api.getTags).toHaveBeenCalledTimes(2)
    expect(list.value.map(t => t.name)).toEqual(['Vue', 'Gin'])
  })
})
