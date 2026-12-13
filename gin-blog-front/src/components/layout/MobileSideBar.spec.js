import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import MobileSideBar from './MobileSideBar.vue'

// 能力开关: 默认是有后端的动态站, 单条用例切成静态站
const caps = vi.hoisted(() => ({ auth: true, comment: true, reaction: true }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))
function asStatic(fn) {
  Object.assign(caps, { auth: false, comment: false, reaction: false })
  return Promise.resolve().then(fn).finally(() => Object.assign(caps, { auth: true, comment: true, reaction: true }))
}

vi.mock('@/api', () => ({
  default: {
    logout: vi.fn(),
    getUser: vi.fn(),
    getUnreadNotificationCount: vi.fn(),
  },
}))

const push = vi.fn()
vi.mock('vue-router', () => ({
  useRoute: () => ({ name: 'Home' }),
  useRouter: () => ({ push }),
}))

function mountBar() {
  return mount(MobileSideBar, {
    global: {
      stubs: {
        UDrawer: { props: ['modelValue'], template: '<div><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a><slot /></a>' },
      },
    },
  })
}

describe('手机端侧边栏', () => {
  it('没有账号能力时侧边栏不显示登录', () => asStatic(() => {
    const wrapper = mountBar()
    expect(wrapper.text()).not.toContain('登录')
    expect(wrapper.text()).toContain('专栏')
  }))

  beforeEach(() => {
    setActivePinia(createPinia())
    push.mockReset()
    api.logout.mockReset().mockResolvedValue({ code: 0 })
    window.$notify = { success: vi.fn() }
  })

  // 手机侧边栏同样要能进专栏列表, 不能只有桌面菜单有
  it('菜单里有专栏入口', () => {
    expect(mountBar().text()).toContain('专栏')
  })

  // 回归: 原来只打开登录框, 侧边栏留在后面, 登录完还占着半屏
  it('点登录先收起侧边栏', async () => {
    const appStore = useAppStore()
    appStore.setCollapsed(true)
    const wrapper = mountBar()

    await wrapper.findAll('button').find(b => b.text() === '登录').trigger('click')

    expect(appStore.collapsed).toBe(false)
    expect(appStore.loginFlag).toBe(true)
  })

  // 非正方形头像不会把侧边栏撑开成椭圆
  it('作者头像固定宽高并裁成圆形', () => {
    const wrapper = mountBar()
    const img = wrapper.find('img[alt="作者头像"]')
    expect(img.classes()).toEqual(expect.arrayContaining(['h-20', 'w-20', 'rounded-full', 'object-cover']))
  })

  // 退出后侧边栏还开着, 底下已经是未登录的入口, 看起来像没退成功
  it('退出登录先收起侧边栏', async () => {
    const appStore = useAppStore()
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    userStore.setLoggedIn()
    appStore.setCollapsed(true)
    const wrapper = mountBar()

    await wrapper.findAll('button').find(b => b.text() === '退出登录').trigger('click')
    await flushPromises()

    expect(appStore.collapsed).toBe(false)
    expect(userStore.loggedIn).toBe(false)
    expect(window.$notify.success).toHaveBeenCalled()
  })
})
