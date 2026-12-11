import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import api from '@/api'
import { useAppStore } from '@/store'
import ResetPassword from './ResetPassword.vue'

vi.mock('@/api', () => ({
  default: {
    resetPassword: vi.fn(),
  },
}))

const route = reactive({ query: { code: 'abc123' } })
const replace = vi.fn()
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => route,
  useRouter: () => ({ replace }),
}))

function mountPage() {
  return mount(ResetPassword, {
    global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
  })
}

async function fill(wrapper, password, confirm) {
  const [p, c] = wrapper.findAll('input')
  p.setValue(password)
  c.setValue(confirm)
  await wrapper.vm.$nextTick()
}

beforeEach(() => {
  setActivePinia(createPinia())
  route.query = { code: 'abc123' }
  replace.mockReset()
  api.resetPassword.mockReset().mockResolvedValue({ code: 0 })
  window.$message = { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
  window.$notify = { success: vi.fn() }
})

describe('重置密码页', () => {
  it('两次密码一致时用 code 提交, 成功后引导登录', async () => {
    const wrapper = mountPage()
    await fill(wrapper, 'newpass6', 'newpass6')

    await wrapper.find('form').trigger('submit')
    await vi.waitFor(() => expect(api.resetPassword).toHaveBeenCalledWith({
      code: 'abc123',
      password: 'newpass6',
    }))

    await vi.waitFor(() => expect(useAppStore().loginFlag).toBe(true))
    expect(replace).toHaveBeenCalledWith('/')
    expect(window.$notify.success).toHaveBeenCalled()
  })

  it('两次密码不一致时不发请求', async () => {
    const wrapper = mountPage()
    await fill(wrapper, 'newpass6', 'other')

    await wrapper.find('form').trigger('submit')
    await wrapper.vm.$nextTick()

    expect(window.$message.warning).toHaveBeenCalled()
    expect(api.resetPassword).not.toHaveBeenCalled()
  })

  it('链接里没有 code 时提示链接不完整', async () => {
    route.query = {}
    const wrapper = mountPage()

    expect(wrapper.text()).toContain('链接不完整')
    expect(wrapper.find('form').exists()).toBe(false)
  })
})

describe('重置密码页的密码可见切换', () => {
  it('点显示密码后两格都变成明文', async () => {
    const wrapper = mountPage()
    const inputs = () => wrapper.findAll('input')
    expect(inputs()[0].attributes('type')).toBe('password')

    await wrapper.findAll('button').find(b => b.text() === '显示密码').trigger('click')

    expect(inputs()[0].attributes('type')).toBe('text')
    expect(inputs()[1].attributes('type')).toBe('text')
    // 提交仍然正常: 只是改 type, 不影响 v-model
    await fill(wrapper, 'newpass6', 'newpass6')
    await wrapper.find('form').trigger('submit')
    await vi.waitFor(() => expect(api.resetPassword).toHaveBeenCalledWith({ code: 'abc123', password: 'newpass6' }))
  })
})

describe('重置密码页的大写锁定提示', () => {
  it('检测到大写锁定显示提示', async () => {
    const wrapper = mountPage()
    const input = wrapper.findAll('input')[0]
    const event = new KeyboardEvent('keydown', { key: 'A' })
    event.getModifierState = () => true
    input.element.dispatchEvent(event)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('大写锁定已开启')
  })
})
