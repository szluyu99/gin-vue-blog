import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useThemeStore } from '@/store'

import MenuCollapse from './MenuCollapse.vue'

function stubMatchMedia(matches) {
  window.matchMedia = vi.fn().mockImplementation(query => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

describe('侧边栏折叠按钮', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('桌面端点击切换持久化偏好', async () => {
    stubMatchMedia(false)
    const wrapper = mount(MenuCollapse)
    const store = useThemeStore()
    const before = store.collapsed

    await wrapper.get('button').trigger('click')

    expect(store.collapsed).toBe(!before)
  })

  // 窄屏侧栏本来就固定收成图标栏, 这个按钮只会把桌面端的偏好改掉
  it('窄屏下不渲染', () => {
    stubMatchMedia(true)
    const wrapper = mount(MenuCollapse)
    expect(wrapper.find('button').exists()).toBe(false)
  })
})
