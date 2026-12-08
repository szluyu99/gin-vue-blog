import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import api from '@/api'
import { useNotificationStore, useUserStore } from '@/store'
import AppHeader from './AppHeader.vue'

vi.mock('@/api', () => ({
  default: {
    getUnreadNotificationCount: vi.fn().mockResolvedValue({ code: 0, data: 0 }),
    getNotifications: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    readNotifications: vi.fn().mockResolvedValue({ code: 0 }),
    logout: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
})

function mountHeader() {
  return mount(AppHeader, {
    global: { plugins: [router], stubs: { MobileSideBar: true } },
  })
}

describe('顶部导航', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getUnreadNotificationCount.mockClear()
  })

  // 头像原来是一张 img, 下拉菜单靠 :focus-within 展开, 它自己却不可聚焦:
  // 键盘用户打不开「个人中心 / 退出登录」
  it('登录后的头像是一个可聚焦的菜单按钮', () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1, avatar: '', nickname: '博主' }
    userStore.loggedIn = true
    const wrapper = mountHeader()

    const btn = wrapper.find('button[aria-label="用户菜单"]')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('aria-haspopup')).toBe('true')
    // 按钮已经有名称, 里面的头像图不再重复念一遍
    expect(btn.find('img').attributes('alt')).toBe('')
    expect(wrapper.text()).toContain('退出登录')
  })

  // 回归: 列表请求失败时 store.list 为空, 下拉显示成「还没有通知」, 看起来像真的没有
  it('通知下拉加载失败时给出重试, 不显示「还没有通知」', async () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    api.getNotifications.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountHeader()

    await wrapper.find('button[aria-label="站内通知"]').trigger('focus')
    await vi.waitFor(() => expect(wrapper.text()).toContain('通知没加载出来'))

    expect(wrapper.text()).not.toContain('还没有通知')
    expect(wrapper.findAll('button').some(b => b.text() === '点此重试')).toBe(true)
  })

  // 「全部已读」在途时原来按钮毫无变化, 连点也不知道有没有生效
  it('全部已读在途时按钮置灰并显示标记中', async () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    useNotificationStore().unreadCount = 2
    let resolve
    api.readNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountHeader()

    const btn = wrapper.findAll('button').find(b => b.text().includes('全部已读'))
    await btn.trigger('click')
    await wrapper.vm.$nextTick()

    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.text()).toContain('标记中')

    resolve({ code: 0 })
    await flushPromises()
  })

  // 连点退出登录原来会弹两条「退出登录成功」
  it('连点退出登录只弹一次成功提示', async () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    window.$notify = { success: vi.fn() }
    let resolve
    api.logout.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountHeader()

    const btn = wrapper.findAll('button').find(b => b.text().includes('退出登录'))
    btn.trigger('click')
    btn.trigger('click')
    resolve({ code: 0 })
    await flushPromises()

    expect(window.$notify.success).toHaveBeenCalledTimes(1)
  })
})
