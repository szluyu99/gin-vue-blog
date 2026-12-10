import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import App from './App.vue'

// App 挂载时会拉站点配置 / 页面封面并上报访问, 测试里只关心骨架, 接口给空数据
vi.mock('@/api', () => ({
  default: {
    getPageList: vi.fn(() => Promise.resolve({ code: 0, data: [] })),
    getHomeData: vi.fn(() => Promise.resolve({ code: 0, data: { blog_config: {} } })),
    report: vi.fn(() => Promise.resolve({ code: 0 })),
  },
}))

const stubs = {
  AppHeader: true,
  DeskPet: true,
  GlobalModal: true,
  MobileBottomNav: true,
  RouterView: { template: '<div>页面内容</div>' },
  SideTools: true,
  UToast: true,
}

describe('页面骨架', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    api.getPageList.mockReset().mockResolvedValue({ code: 0, data: [] })
    api.getHomeData.mockReset().mockResolvedValue({ code: 0, data: { blog_config: {} } })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // 后端短暂不可用时三处初始化请求一起失败, 原来会成为未捕获的 rejection,
  // 被错误上报当成前端异常记下来
  it('初始化请求失败时不留未捕获的 rejection', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    api.getPageList.mockRejectedValue(new Error('page'))
    api.getHomeData.mockRejectedValue(new Error('home'))

    mount(App, { global: { stubs } })

    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalledTimes(2))
  })

  it('键盘第一个 Tab 能跳到正文, 目标就是主内容地标', () => {
    const wrapper = mount(App, { global: { stubs } })
    const link = wrapper.find('a.skip-link')

    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('#main-content')
    expect(link.text()).toBe('跳到正文')

    const main = wrapper.find('main#main-content')
    expect(main.exists()).toBe(true)
    // 落到正文后不能因为 tabindex=-1 多出一个焦点框
    expect(main.attributes('tabindex')).toBe('-1')
  })

  it('整页只有一个 main, 页面内部不再各套一层', () => {
    const wrapper = mount(App, { global: { stubs } })
    expect(wrapper.findAll('main')).toHaveLength(1)
  })
})
