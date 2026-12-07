import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import Favorite from './Favorite.vue'

vi.mock('@/api', () => ({
  default: {
    saveFavorite: vi.fn(),
    removeFavorite: vi.fn(),
  },
}))

function mountButton(props = {}) {
  return mount(Favorite, { props: { articleId: 3, isFavorite: false, ...props } })
}

describe('文章收藏按钮', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.saveFavorite.mockReset().mockResolvedValue({ code: 0 })
    api.removeFavorite.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), info: vi.fn(), error: vi.fn() }
  })

  it('未登录时点收藏打开登录框, 不发请求', async () => {
    const wrapper = mountButton()
    await wrapper.find('button').trigger('click')

    expect(useAppStore().loginFlag).toBe(true)
    expect(api.saveFavorite).not.toHaveBeenCalled()
  })

  it('登录后点一下收藏, 再点一下取消', async () => {
    useUserStore().userInfo = { id: 1 }
    const wrapper = mountButton()
    const btn = wrapper.find('button')
    expect(btn.text()).toContain('收藏')
    expect(btn.attributes('aria-pressed')).toBe('false')

    await btn.trigger('click')
    expect(api.saveFavorite).toHaveBeenCalledWith(3)
    expect(btn.text()).toContain('取消收藏')
    expect(btn.attributes('aria-pressed')).toBe('true')
    expect(window.$message.success).toHaveBeenCalled()

    await btn.trigger('click')
    expect(api.removeFavorite).toHaveBeenCalledWith(3)
    expect(btn.text()).toContain('收藏')
  })

  it('服务端已收藏时按钮一开始就是选中状态', () => {
    const wrapper = mountButton({ isFavorite: true })
    expect(wrapper.find('button').text()).toContain('取消收藏')
  })

  it('请求失败时不改状态', async () => {
    useUserStore().userInfo = { id: 1 }
    api.saveFavorite.mockRejectedValue(new Error('boom'))
    const wrapper = mountButton()

    await wrapper.find('button').trigger('click')
    expect(wrapper.find('button').text()).toContain('收藏')
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  it('显示收藏数, 收藏 / 取消后跟着变化', async () => {
    useUserStore().userInfo = { id: 1 }
    const wrapper = mountButton({ favoriteCount: 5 })
    expect(wrapper.find('button').text()).toContain('5')

    await wrapper.find('button').trigger('click')
    expect(wrapper.find('button').text()).toContain('6')

    await wrapper.find('button').trigger('click')
    expect(wrapper.find('button').text()).toContain('5')
  })

  it('没有收藏时不显示 0', () => {
    expect(mountButton({ favoriteCount: 0 }).find('button').text()).not.toContain('0')
  })
})
