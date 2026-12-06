import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useUserStore } from '@/store'
import Reward from './Reward.vue'

vi.mock('@/api', () => ({
  default: { saveLikeArticle: vi.fn() },
}))

describe('文章点赞', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useUserStore().userInfo.id = 1
    window.$message = { success: vi.fn(), info: vi.fn() }
  })

  it('请求没回来前连点只发一次, 计数只加 1', async () => {
    let resolve
    api.saveLikeArticle.mockReset().mockImplementation(() => new Promise(r => resolve = r))
    const wrapper = mount(Reward, { props: { articleId: 3, likeCount: 5 } })

    const like = wrapper.find('button[aria-pressed]')
    await like.trigger('click')
    await like.trigger('click')
    expect(api.saveLikeArticle).toHaveBeenCalledTimes(1)
    expect(like.attributes('aria-busy')).toBe('true')

    resolve({ code: 0 })
    await flushPromises()
    expect(like.text()).toContain('6')
    expect(like.attributes('aria-pressed')).toBe('true')
    expect(like.attributes('aria-busy')).toBe('false')
  })

  it('失败后可以再点', async () => {
    api.saveLikeArticle.mockReset().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ code: 0 })
    const wrapper = mount(Reward, { props: { articleId: 3, likeCount: 5 } })
    const like = wrapper.find('button[aria-pressed]')

    await like.trigger('click')
    await flushPromises()
    await like.trigger('click')
    await flushPromises()
    expect(api.saveLikeArticle).toHaveBeenCalledTimes(2)
    expect(like.text()).toContain('6')
  })
})
