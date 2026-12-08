import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { addDynamicRoutes } from '@/router'
import { useAuthStore } from '@/store'
import { getLocal, setLocal } from '@/utils'
import Login from './Login.vue'

vi.mock('@/api', () => ({
  default: {
    login: vi.fn(),
    getUserInfo: vi.fn().mockResolvedValue({ code: 0, data: { id: 1, nickname: 'admin' } }),
  },
}))

vi.mock('@/router', async importOriginal => ({
  ...await importOriginal(),
  addDynamicRoutes: vi.fn().mockResolvedValue(true),
}))

const push = vi.fn()
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push }),
}))

function mountPage() {
  return mount(Login, {
    global: { stubs: { AppPage: { template: '<div><slot /></div>' } } },
  })
}

describe('登录页', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    push.mockClear()
    window.$message = { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
    api.login.mockReset()
    api.login.mockResolvedValue({ code: 0, data: { token: 'tk' } })
    addDynamicRoutes.mockReset().mockResolvedValue(true)
  })

  // 用户名最长 50、密码 4-20 位: 和后端一致, 超出长度在输入框里就输不进去
  it('用户名和密码输入框带上长度上限', () => {
    const wrapper = mountPage()

    const byLabel = label => wrapper.find(`input[aria-label="${label}"]`)
    expect(byLabel('用户名').attributes('maxlength')).toBe('50')
    expect(byLabel('密码').attributes('maxlength')).toBe('20')
  })

  it('不勾选记住我时不会保存账号', async () => {
    // 回归 A8: isRemember 是 useStorage 返回的 Ref, 少写 .value 会恒为真,
    // 取消勾选也照样写进 localStorage
    setLocal('loginInfo', { username: 'old' })
    const wrapper = mountPage()
    wrapper.vm.isRemember = false
    wrapper.vm.loginForm.password = '123456'

    await wrapper.vm.handleLogin()
    await vi.waitFor(() => expect(push).toHaveBeenCalled())

    expect(getLocal('loginInfo')).toBeNull()
  })

  it('勾选记住我时只保存用户名, 不保存密码', async () => {
    const wrapper = mountPage()
    wrapper.vm.isRemember = true
    wrapper.vm.loginForm.username = 'admin'
    wrapper.vm.loginForm.password = '123456'

    await wrapper.vm.handleLogin()
    await vi.waitFor(() => expect(push).toHaveBeenCalled())

    expect(getLocal('loginInfo')).toEqual({ username: 'admin' })
  })

  it('登录失败时 loading 会复位, 且不产生未捕获的 rejection', async () => {
    // doLogin 里只有 try/finally, 调用处必须 .catch 兜住
    api.login.mockRejectedValue({ code: 1004, message: '用户名或密码错误' })
    const wrapper = mountPage()

    await expect(wrapper.vm.handleLogin()).resolves.toBeUndefined()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  // 菜单接口失败时原来照样报「登录成功」并跳过去, 结果是一个没有动态路由的 404
  it('菜单加载失败时清掉登录标记, 不提示成功也不跳转', async () => {
    addDynamicRoutes.mockResolvedValueOnce(false)
    const wrapper = mountPage()
    wrapper.vm.loginForm.username = 'admin'
    wrapper.vm.loginForm.password = '123456'

    await wrapper.vm.handleLogin()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(useAuthStore().loggedIn).toBe(false)
    expect(window.$message.success).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  // 资料接口失败也不能留下「已登录但没有用户信息 / 路由」的半截状态
  it('资料加载失败时清掉登录标记, 不提示成功', async () => {
    api.getUserInfo.mockRejectedValueOnce({ code: 1201, message: '登录已过期' })
    const wrapper = mountPage()
    wrapper.vm.loginForm.username = 'admin'
    wrapper.vm.loginForm.password = '123456'

    await wrapper.vm.handleLogin()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(useAuthStore().loggedIn).toBe(false)
    expect(window.$message.success).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('用户名或密码为空时直接提示', async () => {
    const wrapper = mountPage()
    wrapper.vm.loginForm.username = ''

    await wrapper.vm.handleLogin()

    expect(window.$message.warning).toHaveBeenCalledWith('请输入用户名和密码')
    expect(api.login).not.toHaveBeenCalled()
  })

  // 回归: 密码框连按回车 / 连点登录时, 按钮的 loading 挡不住这段空窗,
  // 会发两次登录、弹两次成功提示
  it('登录请求在途时连点只提交一次', async () => {
    let resolveLogin
    api.login.mockImplementation(() => new Promise((r) => {
      resolveLogin = r
    }))
    const wrapper = mountPage()
    wrapper.vm.loginForm.username = 'admin'
    wrapper.vm.loginForm.password = '123456'

    wrapper.vm.handleLogin()
    wrapper.vm.handleLogin()
    await vi.waitFor(() => expect(api.login).toHaveBeenCalled())
    expect(api.login).toHaveBeenCalledTimes(1)

    resolveLogin({ code: 0, data: {} })
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
  })

  // 连真后端时预填账号密码等于把凭据写在页面上; 演示站(mock)才预填
  // vitest.config.js 里 VITE_USE_MOCK 固定为 'false', 所以这里应该是空的
  it('非 mock 模式下不预填演示账号', () => {
    const wrapper = mountPage()

    expect(wrapper.vm.loginForm.username).toBe('')
    expect(wrapper.vm.loginForm.password).toBe('')
  })

  it('记住的账号仍会回填, 旧版本残留的密码会被清掉', async () => {
    setLocal('loginInfo', { username: 'admin', password: '123456' })
    const wrapper = mountPage()

    expect(wrapper.vm.loginForm.username).toBe('admin')
    expect(wrapper.vm.loginForm.password).toBe('')
    expect(getLocal('loginInfo')).toEqual({ username: 'admin' })
  })

  it('中文输入法组词回车不提交登录', async () => {
    const wrapper = mountPage()
    wrapper.vm.loginForm.username = 'admin'
    wrapper.vm.loginForm.password = '123456'

    await wrapper.vm.handleLogin({ isComposing: true })
    await wrapper.vm.handleLogin({ keyCode: 229 })

    expect(api.login).not.toHaveBeenCalled()
  })
})
