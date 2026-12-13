import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import Reward from './Reward.vue'

// 能力开关: 默认是有后端的动态站, 单条用例切成静态站
const caps = vi.hoisted(() => ({ auth: true, comment: true, reaction: true }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))
function asStatic(fn) {
  Object.assign(caps, { auth: false, comment: false, reaction: false })
  return Promise.resolve().then(fn).finally(() => Object.assign(caps, { auth: true, comment: true, reaction: true }))
}

vi.mock('@/api', () => ({
  default: { saveLikeArticle: vi.fn() },
}))

describe('文章点赞', () => {
  // 点赞要后端记账, 静态站只留打赏
  it('没有点赞能力时只显示打赏', () => asStatic(() => {
    const wrapper = mount(Reward, { props: { articleId: 3, likeCount: 5 } })
    expect(wrapper.find('button[aria-pressed]').exists()).toBe(false)
    expect(wrapper.text()).toContain('打赏')
  }))

  beforeEach(() => {
    setActivePinia(createPinia())
    useUserStore().userInfo.id = 1
    window.$message = { success: vi.fn(), info: vi.fn() }
  })

  it('请求没回来前连点只发一次, 计数只加 1', async () => {
    let resolve
    useUserStore().setLoggedIn()
    api.saveLikeArticle.mockReset().mockImplementation(() => new Promise(r => resolve = r))
    const wrapper = mount(Reward, { props: { articleId: 3, likeCount: 5 } })

    const like = wrapper.find('button[aria-pressed]')
    await like.trigger('click')
    await like.trigger('click')
    expect(api.saveLikeArticle).toHaveBeenCalledTimes(1)
    expect(like.attributes('aria-busy')).toBe('true')
    // 按钮要能看出正在处理, 否则弱网下连点像没点上
    expect(like.attributes('disabled')).toBeDefined()
    expect(like.text()).toContain('处理中')

    resolve({ code: 0 })
    await flushPromises()
    expect(like.text()).toContain('6')
    expect(like.attributes('aria-pressed')).toBe('true')
    expect(like.attributes('aria-busy')).toBe('false')
  })

  it('失败后可以再点', async () => {
    useUserStore().setLoggedIn()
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

  // 请求在途时退出登录, 响应回来不能把点赞状态和计数写回已登出的页面
  it('退出登录后旧请求的结果不改变计数', async () => {
    const store = useUserStore()
    store.setLoggedIn()
    let resolve
    api.saveLikeArticle.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mount(Reward, { props: { articleId: 3, likeCount: 5 } })
    const like = wrapper.find('button[aria-pressed]')

    const pending = like.trigger('click')
    store.resetLoginState()
    resolve({ code: 0 })
    await pending
    await flushPromises()

    expect(like.text()).toContain('5')
    expect(like.attributes('aria-pressed')).toBe('false')
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  // 强刷后资料还没回来时 userId 是 '': 点赞成功不能被当成「换了账号」丢掉,
  // 否则按钮还是未点赞、服务器已经点上, 再点一次反而变成取消
  it('资料未返回时点赞, 成功结果照常更新', async () => {
    const store = useUserStore()
    store.userInfo = { id: '', articleLikeSet: [], commentLikeSet: [] }
    store.setLoggedIn()
    let resolve
    api.saveLikeArticle.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mount(Reward, { props: { articleId: 3, likeCount: 5 } })
    const like = wrapper.find('button[aria-pressed]')

    const pending = like.trigger('click')
    // 点赞请求在途时资料才回来
    store.userInfo = { id: 7, articleLikeSet: [], commentLikeSet: [] }
    resolve({ code: 0 })
    await pending
    await flushPromises()

    expect(like.text()).toContain('6')
    expect(like.attributes('aria-pressed')).toBe('true')
    expect(window.$message.success).toHaveBeenCalledWith('已点赞')
  })

  // 详情还在加载时 articleId 是 0, 这时点赞会请求一篇不存在的文章
  it('文章 id 还没加载出来时按钮不可点', () => {
    const wrapper = mount(Reward, { props: { articleId: 0, likeCount: 5 } })
    expect(wrapper.find('button[aria-pressed]').attributes('disabled')).toBeDefined()
  })
})

// 未登录时点赞: 登录成功后自动补上, 不用用户回来再点一次
describe('文章点赞的登录后补做', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.$message = { success: vi.fn(), info: vi.fn() }
  })

  it('未登录点赞只打开登录框, 登录后自动发出点赞请求', async () => {
    api.saveLikeArticle.mockReset().mockResolvedValue({ code: 0 })
    const appStore = useAppStore()
    const wrapper = mount(Reward, { props: { articleId: 3, likeCount: 5 } })

    await wrapper.find('button[aria-pressed]').trigger('click')
    expect(appStore.loginFlag).toBe(true)
    expect(api.saveLikeArticle).not.toHaveBeenCalled()

    // 模拟登录成功: 标记登录态并执行补做的动作
    useUserStore().setLoggedIn()
    appStore.runAfterLogin()
    await flushPromises()

    expect(api.saveLikeArticle).toHaveBeenCalledWith(3)
    expect(wrapper.find('button[aria-pressed]').text()).toContain('6')
  })
})
