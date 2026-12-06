import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAppStore } from '@/store'
import GlobalModal from './index.vue'

vi.mock('@/components/modal/SearchModal.vue', () => ({ __esModule: true, default: { name: 'SearchModal', template: '<div data-modal="search" />' } }))
vi.mock('@/components/modal/LoginModal.vue', () => ({ __esModule: true, default: { name: 'LoginModal', template: '<div data-modal="login" />' } }))
vi.mock('@/components/modal/RegisterModal.vue', () => ({ __esModule: true, default: { name: 'RegisterModal', template: '<div data-modal="register" />' } }))
vi.mock('@/components/modal/ForgotPasswordModal.vue', () => ({ __esModule: true, default: { name: 'ForgotPasswordModal', template: '<div data-modal="forgot" />' } }))

describe('全局弹窗按需挂载', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.requestIdleCallback = undefined
  })

  it('没打开过的弹窗不挂载, 打开后挂上并在关闭后保留', async () => {
    const store = useAppStore()
    const wrapper = mount(GlobalModal)
    await flushPromises()
    expect(wrapper.find('[data-modal]').exists()).toBe(false)

    store.setLoginFlag(true)
    await flushPromises()
    expect(wrapper.find('[data-modal="login"]').exists()).toBe(true)
    expect(wrapper.find('[data-modal="search"]').exists()).toBe(false)

    store.setLoginFlag(false)
    await flushPromises()
    // 留着, 关闭动画和焦点归还由弹窗自己处理
    expect(wrapper.find('[data-modal="login"]').exists()).toBe(true)
  })
})
