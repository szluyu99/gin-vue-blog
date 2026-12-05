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
