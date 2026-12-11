import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import LoginModal from './LoginModal.vue'

vi.mock('@/api', () => ({
  default: {
    login: vi.fn(),
    getUser: vi.fn().mockResolvedValue({
      code: 0,
      data: { id: 1, nickname: 'me', article_like_set: [], comment_like_set: [] },
    }),
    logout: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

// UModal 用 Teleport 挂到 body, 所以从 document 上取输入框
function inputs() {
  return [...document.querySelectorAll('input')]
}

async function openModal(wrapper, appStore) {
  appStore.setLoginFlag(true)
  await wrapper.vm.$nextTick()
  const [username, password] = inputs()
  return { username: username.value, password: password.value }
}

// v-model 靠 input 事件, 直接改 DOM 值再派发
async function fill(username, password) {
  const [u, p] = inputs()
  u.value = username
  u.dispatchEvent(new Event('input'))
  p.value = password
  p.dispatchEvent(new Event('input'))
}

describe('登录框的用户名回填', () => {
  let appStore
  let userStore

  beforeEach(() => {
    document.body.innerHTML = ''
    setActivePinia(createPinia())
    appStore = useAppStore()
    userStore = useUserStore()
    api.login.mockReset().mockResolvedValue({ code: 0, data: { token: 'tk' } })
    window.$message = { warning: vi.fn() }
    window.$notify = { success: vi.fn() }
  })

  // 回归: 原来写死了作者的示例账号 test@qq.com / 11111
  it('没登录成功过时是空的, 不带任何示例账号', async () => {
    const wrapper = mount(LoginModal, { attachTo: document.body })
    expect(await openModal(wrapper, appStore)).toEqual({ username: '', password: '' })
  })

  // 回归: GlobalModal 是先把 flag 置 true 再挂载弹窗的, 第一次打开时
  // 不带 immediate 的 watch 根本不会跑, 上次登录的用户名填不上
  it('第一次打开(挂载时 flag 已是 true)也回填上次登录的用户名', async () => {
    userStore.lastUsername = 'old@example.com'
    // 刚注册的邮箱优先级最高, 也只有在打开时的 watch 里才会写进去
    appStore.setPrefillUsername('new@example.com')
    appStore.setLoginFlag(true)
    mount(LoginModal, { attachTo: document.body })

    const [username] = inputs()
    expect(username.value).toBe('new@example.com')
  })

  it('登录按钮用主题主色, 不再写死浅蓝 (白字只有 2.5:1)', async () => {
    const wrapper = mount(LoginModal, { attachTo: document.body })
    await openModal(wrapper, appStore)

    const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '登录')
    expect(button.className).toContain('bg-primary')
    expect(button.className).toContain('text-on-primary')
    expect(button.className).not.toContain('bg-blue')
  })

  it('用户名 / 密码输入框在 label 里, 读屏能念出字段名', async () => {
    const wrapper = mount(LoginModal, { attachTo: document.body })
    await openModal(wrapper, appStore)

    for (const text of ['用户名', '密码']) {
      const label = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(text))
      expect(label, text).toBeTruthy()
      expect(label.querySelector('input'), text).toBeTruthy()
    }
  })

  it('用户名 / 密码带 autocomplete, 浏览器的密码管理器能认出来', async () => {
    const wrapper = mount(LoginModal, { attachTo: document.body })
    await openModal(wrapper, appStore)

    const [username, password] = inputs()
    expect(username.getAttribute('autocomplete')).toBe('username')
    expect(password.getAttribute('autocomplete')).toBe('current-password')
  })

  it('登录成功后记住用户名, 下次打开自动填上但密码留空', async () => {
    const wrapper = mount(LoginModal, { attachTo: document.body })
    appStore.setLoginFlag(true)
    await wrapper.vm.$nextTick()

    await fill('me@example.com', 'pwd')
    await wrapper.vm.$nextTick()

    // 模态框里的按钮顺序: 关闭 / 登录 / 立即注册 / 忘记密码
    ;[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '登录').click()
    await vi.waitFor(() => expect(api.login).toHaveBeenCalled())
    await wrapper.vm.$nextTick()

    expect(api.login).toHaveBeenCalledWith({ username: 'me@example.com', password: 'pwd' })
    expect(userStore.lastUsername).toBe('me@example.com')

    // 登录成功后模态框自己关掉, 再打开时才会重新回填
    await vi.waitFor(() => expect(appStore.loginFlag).toBe(false))
    expect(await openModal(wrapper, appStore)).toEqual({
      username: 'me@example.com',
      password: '',
    })
  })

  it('退出登录不忘记用户名', () => {
    userStore.setLastUsername('me@example.com')
    userStore.setLoggedIn()
    userStore.resetLoginState()
    expect(userStore.loggedIn).toBe(false)
    expect(userStore.lastUsername).toBe('me@example.com')
  })

  it('刚注册完优先填注册用的邮箱', async () => {
    userStore.setLastUsername('old@example.com')
    appStore.setPrefillUsername('new@example.com')
    const wrapper = mount(LoginModal, { attachTo: document.body })
    expect((await openModal(wrapper, appStore)).username).toBe('new@example.com')
  })

  // 回归: 以前 handleLogin 起完请求就不管了, 连点会发两次登录
  it('登录请求在途时连点只发一次, 按钮禁用并显示登录中', async () => {
    let resolve
    api.login.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mount(LoginModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    await fill('me@example.com', 'pwd')
    await wrapper.vm.$nextTick()

    const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '登录')
    button.click()
    button.click()
    await wrapper.vm.$nextTick()

    expect(api.login).toHaveBeenCalledTimes(1)
    expect(button.disabled).toBe(true)
    expect(button.textContent.trim()).toBe('登录中…')

    resolve({ code: 0 })
    await vi.waitFor(() => expect(appStore.loginFlag).toBe(false))
  })

  // 按回车走的是 form 的原生 submit, 不是按钮的 click
  it('登录框是 form, 提交事件会发起登录', async () => {
    api.login.mockReset().mockResolvedValue({ code: 0 })
    const wrapper = mount(LoginModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    await fill('me@example.com', 'pwd')

    document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

    await vi.waitFor(() => expect(api.login).toHaveBeenCalledWith({ username: 'me@example.com', password: 'pwd' }))
  })

  // 登录接口成功、资料接口失败: 登录态已经建立, 不能把用户卡在登录框里
  it('资料请求失败也关闭登录框并保留登录态', async () => {
    api.getUser.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mount(LoginModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    await fill('me@example.com', 'pwd')
    await wrapper.vm.$nextTick()

    ;[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '登录').click()
    await vi.waitFor(() => expect(api.login).toHaveBeenCalled())
    await vi.waitFor(() => expect(appStore.loginFlag).toBe(false))

    expect(userStore.loggedIn).toBe(true)
  })
})

describe('登录框的密码可见切换', () => {
  let appStore

  beforeEach(() => {
    document.body.innerHTML = ''
    setActivePinia(createPinia())
    appStore = useAppStore()
    window.$message = { warning: vi.fn() }
    window.$notify = { success: vi.fn() }
  })

  it('点眼睛按钮在明文和密文之间切换, 关闭后回到密文', async () => {
    const wrapper = mount(LoginModal, { attachTo: document.body })
    await openModal(wrapper, appStore)

    const passwordInput = () => document.querySelectorAll('input')[1]
    expect(passwordInput().type).toBe('password')

    document.querySelector('button[aria-label="显示密码"]').click()
    await wrapper.vm.$nextTick()
    expect(passwordInput().type).toBe('text')
    // 切换后按钮改叫「隐藏密码」, 读屏知道再点会变回去
    expect(document.querySelector('button[aria-label="隐藏密码"]')).toBeTruthy()

    document.querySelector('button[aria-label="隐藏密码"]').click()
    await wrapper.vm.$nextTick()
    expect(passwordInput().type).toBe('password')

    // 显示状态下关掉再打开: 不能把明文状态带过去
    document.querySelector('button[aria-label="显示密码"]').click()
    await wrapper.vm.$nextTick()
    appStore.setLoginFlag(false)
    await wrapper.vm.$nextTick()
    appStore.setLoginFlag(true)
    await wrapper.vm.$nextTick()

    expect(passwordInput().type).toBe('password')
    wrapper.unmount()
  })
})

// 未登录时点「点赞 / 收藏」会先弹登录框, 登录成功后要把那次操作补上
describe('登录后的补做动作', () => {
  let appStore

  beforeEach(() => {
    document.body.innerHTML = ''
    setActivePinia(createPinia())
    appStore = useAppStore()
    api.login.mockReset().mockResolvedValue({ code: 0, data: { token: 'tk' } })
    window.$message = { warning: vi.fn() }
    window.$notify = { success: vi.fn() }
  })

  it('登录成功后执行记下的动作', async () => {
    const action = vi.fn()
    const wrapper = mount(LoginModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    appStore.setAfterLogin(action)
    await fill('me@example.com', 'pwd')
    await wrapper.vm.$nextTick()

    ;[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '登录').click()
    await vi.waitFor(() => expect(action).toHaveBeenCalledTimes(1))
    wrapper.unmount()
  })

  it('关掉登录框会放弃补做, 之后一次登录不会再触发', async () => {
    const action = vi.fn()
    const wrapper = mount(LoginModal, { attachTo: document.body })
    await openModal(wrapper, appStore)
    appStore.setAfterLogin(action)

    appStore.setLoginFlag(false)
    await wrapper.vm.$nextTick()
    appStore.runAfterLogin()

    expect(action).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

// 密码框开着大写锁定: 能看到的输入内容是 SHIFT 后的字符, 用户只看到「密码错误」
describe('登录框的大写锁定提示', () => {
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
    const wrapper = mount(LoginModal, { attachTo: document.body })
    appStore.setLoginFlag(true)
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
