import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import Page404 from './404.vue'

const route = vi.hoisted(() => ({ query: {} }))
const router = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn() }))

vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => router,
}))

function mountPage() {
  return mount(Page404, {
    global: { stubs: { AppPage: { template: '<div><slot /></div>' } } },
  })
}

describe('后台 404', () => {
  beforeEach(() => {
    route.query = {}
    router.back.mockReset()
    router.replace.mockReset()
  })

  // 路由守卫把原地址和来源页带在 query 里, 贴出来才能判断是链接写错还是手输错
  it('展示原本请求的地址', () => {
    route.query = { path: '/no/such?x=1', from: '/article/list' }
    const wrapper = mountPage()

    expect(wrapper.text()).toContain('您访问的页面不存在')
    expect(wrapper.text()).toContain('请求的地址：/no/such?x=1')
  })

  it('直接打开 404 时没有请求地址可展示', () => {
    const wrapper = mountPage()
    expect(wrapper.text()).not.toContain('请求的地址')
  })

  // 直接 router.back() 会回到那个打不开的地址, 又被守卫弹回 404, 看起来像没反应
  it('返回上一页回到来源页, 没有来源时回首页', () => {
    route.query = { path: '/no/such', from: '/article/list' }
    const wrapper = mountPage()

    wrapper.vm.goBack()
    expect(router.replace).toHaveBeenCalledWith('/article/list')

    // 重新挂载让 computed 按新的 query 求值
    route.query = { path: '/no/such' }
    const noFrom = mountPage()
    noFrom.vm.goBack()
    expect(router.replace).toHaveBeenLastCalledWith('/')
  })
})
