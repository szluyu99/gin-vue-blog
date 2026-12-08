import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import api from '@/api'
import { useUserStore } from '@/store'
import AppHeader from './AppHeader.vue'

vi.mock('@/api', async importOriginal => ({
  ...await importOriginal(),
  default: {
    getUnreadNotificationCount: vi.fn().mockResolvedValue({ code: 0, data: 0 }),
    getNotifications: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    readNotifications: vi.fn().mockResolvedValue({ code: 0 }),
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
    const wrapper = mountHeader()

    const btn = wrapper.find('button[aria-label="用户菜单"]')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('aria-haspopup')).toBe('true')
    // 按钮已经有名称, 里面的头像图不再重复念一遍
    expect(btn.find('img').attributes('alt')).toBe('')
    expect(wrapper.text()).toContain('退出登录')
  })
})
