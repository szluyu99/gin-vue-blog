import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import ForgotPasswordModal from './ForgotPasswordModal.vue'

vi.mock('@/api', () => ({
  default: {
    forgotPassword: vi.fn(),
  },
}))

function inputs() {
  return [...document.querySelectorAll('input')]
}

async function openModal(wrapper, appStore, email = '') {
  appStore.setForgotFlag(true)
  await wrapper.vm.$nextTick()
  if (email) {
    const [input] = inputs()
    input.value = email
    input.dispatchEvent(new Event('input'))
    await wrapper.vm.$nextTick()
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
  setActivePinia(createPinia())
  api.forgotPassword.mockReset().mockResolvedValue({ code: 0 })
  window.$message = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
  window.$notify = { success: vi.fn() }
})

describe('找回密码弹窗', () => {
  // 回归: 弹窗是 flag 先置 true 再挂载的, 第一次打开时不带 immediate 的
  // watch 不跑, 上次登录的用户名填不进邮箱框
  it('第一次打开(挂载时 flag 已是 true)也回填上次登录的用户名', async () => {
    const appStore = useAppStore()
    useUserStore().lastUsername = 'me@example.com'
    appStore.setForgotFlag(true)
    mount(ForgotPasswordModal, { attachTo: document.body })

    const [email] = inputs()
    expect(email.value).toBe('me@example.com')
  })

  it('提交注册邮箱后调用接口并关闭弹窗', async () => {
    const appStore = useAppStore()
    const wrapper = mount(ForgotPasswordModal, { attachTo: document.body })
    await openModal(wrapper, appStore, 'me@example.com')

    const form = document.querySelector('form')
    form.dispatchEvent(new Event('submit'))
    await vi.waitFor(() => expect(api.forgotPassword).toHaveBeenCalledWith({ email: 'me@example.com' }))

    expect(appStore.forgotFlag).toBe(false)
    expect(window.$notify.success).toHaveBeenCalled()
  })

  it('邮箱输入框在 label 里, 读屏能念出字段名', async () => {
    const appStore = useAppStore()
    const wrapper = mount(ForgotPasswordModal, { attachTo: document.body })
    await openModal(wrapper, appStore)

    const label = document.querySelector('label')
    expect(label.textContent).toContain('邮箱')
    expect(label.querySelector('input[type="email"]')).toBeTruthy()
  })

  it('不填邮箱只提示, 不发请求', async () => {
    const appStore = useAppStore()
    const wrapper = mount(ForgotPasswordModal, { attachTo: document.body })
    await openModal(wrapper, appStore)

    document.querySelector('form').dispatchEvent(new Event('submit'))
    await wrapper.vm.$nextTick()

    expect(window.$message.warning).toHaveBeenCalled()
    expect(api.forgotPassword).not.toHaveBeenCalled()
    expect(appStore.forgotFlag).toBe(true)
  })

  it('接口失败时保持弹窗打开, 方便重试', async () => {
    api.forgotPassword.mockRejectedValue({ code: 6105, message: '站点未配置邮件服务' })
    const appStore = useAppStore()
    const wrapper = mount(ForgotPasswordModal, { attachTo: document.body })
    await openModal(wrapper, appStore, 'me@example.com')

    document.querySelector('form').dispatchEvent(new Event('submit'))
    await vi.waitFor(() => expect(api.forgotPassword).toHaveBeenCalled())

    expect(appStore.forgotFlag).toBe(true)
  })
})
