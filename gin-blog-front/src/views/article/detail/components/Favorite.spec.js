import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import Favorite from './Favorite.vue'

// 能力开关: 默认是有后端的动态站, 单条用例切成静态站
const caps = vi.hoisted(() => ({ auth: true, comment: true, reaction: true }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))
function asStatic(fn) {
  Object.assign(caps, { auth: false, comment: false, reaction: false })
  return Promise.resolve().then(fn).finally(() => Object.assign(caps, { auth: true, comment: true, reaction: true }))
}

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
  // 收藏存在账号下, 静态站没有账号
  it('没有收藏能力时不渲染按钮', () => asStatic(() => {
    expect(mountButton().find('button').exists()).toBe(false)
  }))

  beforeEach(() => {
    setActivePinia(createPinia())
    api.saveFavorite.mockReset().mockResolvedValue({ code: 0 })
    api.removeFavorite.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), info: vi.fn(), error: vi.fn() }
  })

  it('未登录时点收藏打开登录框, 不发请求; 登录成功后自动补上', async () => {
    const wrapper = mountButton()
    await wrapper.find('button').trigger('click')

    expect(useAppStore().loginFlag).toBe(true)
    expect(api.saveFavorite).not.toHaveBeenCalled()

    // 模拟登录成功: 标记登录态并执行补做的动作
    useUserStore().setLoggedIn()
    useAppStore().runAfterLogin()
    await vi.waitFor(() => expect(api.saveFavorite).toHaveBeenCalledWith(3))
    // 请求回来后才改本地状态, 和直接点击一样
    await vi.waitFor(() => expect(wrapper.find('button').attributes('aria-pressed')).toBe('true'))
  })

  it('登录后点一下收藏, 再点一下取消', async () => {
    useUserStore().userInfo = { id: 1 }
    useUserStore().setLoggedIn()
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
    useUserStore().setLoggedIn()
    api.saveFavorite.mockRejectedValue(new Error('boom'))
    const wrapper = mountButton()

    await wrapper.find('button').trigger('click')
    expect(wrapper.find('button').text()).toContain('收藏')
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  it('显示收藏数, 收藏 / 取消后跟着变化', async () => {
    useUserStore().userInfo = { id: 1 }
    useUserStore().setLoggedIn()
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

  // 弱网下第一次点击后按钮毫无变化, 再点又被静默吞掉, 像没点上
  it('请求在途时按钮置灰, 连点只发一次', async () => {
    useUserStore().userInfo = { id: 1 }
    useUserStore().setLoggedIn()
    let resolve
    api.saveFavorite.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountButton()
    const btn = wrapper.find('button')

    const first = btn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.attributes('aria-busy')).toBe('true')

    await btn.trigger('click')
    expect(api.saveFavorite).toHaveBeenCalledTimes(1)

    resolve({ code: 0 })
    await first
  })

  // 请求在途时退出登录, 响应回来不能把上一个账号的收藏状态写回来
  it('退出登录后旧请求的结果不改变状态和计数', async () => {
    const store = useUserStore()
    store.userInfo = { id: 1 }
    store.loggedIn = true
    let resolve
    api.saveFavorite.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountButton({ favoriteCount: 5 })

    const pending = wrapper.find('button').trigger('click')
    await wrapper.vm.$nextTick()
    store.resetLoginState()
    resolve({ code: 0 })
    await pending

    expect(wrapper.find('button').text()).toContain('收藏')
    expect(wrapper.find('button').text()).toContain('5')
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  // 详情还在加载时 articleId 是 0, 这时点收藏会请求一篇不存在的文章
  it('文章 id 还没加载出来时按钮不可点', () => {
    const wrapper = mountButton({ articleId: 0 })
    expect(wrapper.find('button').attributes('disabled')).toBeDefined()
  })

  // 刷新后 loggedIn 已恢复但资料请求还没回来: userId 为空不能当成未登录
  it('已登录但资料未返回时点收藏不发登录框', async () => {
    useUserStore().setLoggedIn()
    const wrapper = mountButton()
    await wrapper.find('button').trigger('click')

    expect(useAppStore().loginFlag).toBe(false)
    expect(api.saveFavorite).toHaveBeenCalledWith(3)
  })

  // 资料在请求在途时才回来: 收藏成功不能被空 userId 误判成换账号而丢弃
  it('资料未返回时收藏, 成功结果照常更新', async () => {
    const store = useUserStore()
    store.userInfo = { id: '' }
    store.setLoggedIn()
    let resolve
    api.saveFavorite.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountButton({ favoriteCount: 5 })
    const btn = wrapper.find('button')

    const pending = btn.trigger('click')
    store.userInfo = { id: 7 }
    resolve({ code: 0 })
    await pending

    expect(btn.text()).toContain('取消收藏')
    expect(btn.text()).toContain('6')
    expect(window.$message.success).toHaveBeenCalled()
  })
})
