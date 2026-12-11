import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAppStore } from '@/store'
import RegisterModal from './RegisterModal.vue'

vi.mock('@/api', () => ({
  default: {
    register: vi.fn(),
  },
}))

// UModal 用 Teleport 挂到 body, 所以从 document 上取元素
function inputs() {
  return [...document.querySelectorAll('input')]
}

async function openModal(wrapper, appStore) {
  appStore.setRegisterFlag(true)
  await wrapper.vm.$nextTick()
}

async function fill(email, password) {
  const [e, p] = inputs()
  e.value = email
  e.dispatchEvent(new Event('input'))
  p.value = password
  p.dispatchEvent(new Event('input'))
}

function registerButton() {
  return [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '注册' || b.textContent.trim() === '注册中…')
}

describe('注册框', () => {
  let appStore

  beforeEach(() => {
    document.body.innerHTML = ''
    setActivePinia(createPinia())
    appStore = useAppStore()
    api.register.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { warning: vi.fn(), success: vi.fn() }
  })

  // 邮箱列宽 50、密码 4-20 位: 和后端注册接口一致
  it('邮箱和密码输入框限制在后端允许的长度内', async () => {
    const wrapper = mount(RegisterModal, { attachTo: document.body })
    await openModal(wrapper, appStore)

    const [email, password] = inputs()
    expect(email.getAttribute('maxlength')).toBe('50')
    expect(password.getAttribute('maxlength')).toBe('20')
  })

  // 回归: 以前没有在途保护, 连点会重复建号 / 第二次报"邮箱已存在"
  it('注册请求在途时连点只发一次, 按钮禁用并显示注册中', async () => {
    let resolve
    api.register.mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mount(RegisterModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    await fill('new@example.com', 'pwd')
    await wrapper.vm.$nextTick()

    const button = registerButton()
    button.click()
    button.click()
    await wrapper.vm.$nextTick()

    expect(api.register).toHaveBeenCalledTimes(1)
    expect(button.disabled).toBe(true)
    expect(button.textContent.trim()).toBe('注册中…')

    resolve({ code: 0 })
    await vi.waitFor(() => expect(appStore.loginFlag).toBe(true))
    // 注册成功后把邮箱带到登录框, 注册框关掉
    expect(appStore.registerFlag).toBe(false)
    expect(appStore.prefillUsername).toBe('new@example.com')
  })

  // 原正则不允许 . / + 和多级域名, 合法邮箱被前端直接拒掉
  it('带点、加号和多级域名的合法邮箱能提交', async () => {
    const wrapper = mount(RegisterModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    for (const email of ['john.doe@example.com', 'user+tag@example.com', 'a@b.com', 'user@mail.example.com']) {
      api.register.mockClear()
      await fill(email, 'pwd')
      await wrapper.vm.$nextTick()
      registerButton().click()
      await vi.waitFor(() => expect(api.register).toHaveBeenCalledWith({ email, password: 'pwd' }))
    }
  })

  it('邮箱格式不对时不发请求', async () => {
    const wrapper = mount(RegisterModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    for (const email of ['not-an-email', 'a@b', 'a@@b.com', 'a@.com', 'a@b.', 'a b@c.com']) {
      api.register.mockClear()
      await fill(email, 'pwd')
      await wrapper.vm.$nextTick()
      registerButton().click()
      await wrapper.vm.$nextTick()
      expect(api.register).not.toHaveBeenCalled()
    }

    expect(window.$message.warning).toHaveBeenCalledWith('请输入正确的邮箱格式')
  })

  // 按回车走的是 form 的原生 submit, 不是按钮的 click
  it('注册框是 form, 提交事件会发起注册', async () => {
    const wrapper = mount(RegisterModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    await fill('new@example.com', 'pwd')

    document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => expect(api.register).toHaveBeenCalledWith({ email: 'new@example.com', password: 'pwd' }))
  })

  // 共用浏览器时, 关掉再打开不能看到上一个人填的邮箱和密码
  it('关闭后重新打开不保留上一次填的邮箱和密码', async () => {
    const wrapper = mount(RegisterModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    await fill('old@example.com', 'secret')
    await wrapper.vm.$nextTick()

    appStore.setRegisterFlag(false)
    await wrapper.vm.$nextTick()
    appStore.setRegisterFlag(true)
    await wrapper.vm.$nextTick()

    const [email, password] = inputs()
    expect(email.value).toBe('')
    expect(password.value).toBe('')
    wrapper.unmount()
  })
})

describe('注册框的密码可见切换', () => {
  let appStore

  beforeEach(() => {
    document.body.innerHTML = ''
    setActivePinia(createPinia())
    appStore = useAppStore()
    window.$message = { warning: vi.fn() }
    window.$notify = { success: vi.fn() }
  })

  it('点眼睛按钮在明文和密文之间切换', async () => {
    const wrapper = mount(RegisterModal, { attachTo: document.body })
    await openModal(wrapper, appStore)

    const passwordInput = () => document.querySelectorAll('input')[1]
    expect(passwordInput().type).toBe('password')

    document.querySelector('button[aria-label="显示密码"]').click()
    await wrapper.vm.$nextTick()
    expect(passwordInput().type).toBe('text')
    expect(document.querySelector('button[aria-label="隐藏密码"]').getAttribute('aria-pressed')).toBe('true')

    document.querySelector('button[aria-label="隐藏密码"]').click()
    await wrapper.vm.$nextTick()
    expect(passwordInput().type).toBe('password')
    wrapper.unmount()
  })
})

// 密码框开着大写锁定: 能看到的输入内容是 SHIFT 后的字符, 用户只看到「密码错误」
describe('注册框的大写锁定提示', () => {
  let appStore

  beforeEach(() => {
    document.body.innerHTML = ''
    setActivePinia(createPinia())
    appStore = useAppStore()
    window.$message = { warning: vi.fn() }
    window.$notify = { success: vi.fn() }
  })

  function pressCapsLock(input, on) {
    const event = new KeyboardEvent('keydown', { key: 'A' })
    event.getModifierState = () => on
    input.dispatchEvent(event)
  }

  it('检测到大写锁定显示提示, 关闭后消失', async () => {
    const wrapper = mount(RegisterModal, { attachTo: document.body })
    appStore.setRegisterFlag(true)
    await wrapper.vm.$nextTick()

    const password = document.querySelectorAll('input')[1]
    pressCapsLock(password, true)
    await wrapper.vm.$nextTick()
    expect(document.body.textContent).toContain('大写锁定已开启')

    pressCapsLock(password, false)
    await wrapper.vm.$nextTick()
    expect(document.body.textContent).not.toContain('大写锁定已开启')
    wrapper.unmount()
  })
})
