import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useUserStore } from '@/store'
import { IMG_PLACEHOLDER } from '@/utils'

import UserAvatar from './UserAvatar.vue'

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRouter: () => ({ push: vi.fn() }),
}))

describe('顶栏账户按钮', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  // 窄屏时昵称被隐藏, 头像 alt 为空: 按钮必须自己带可访问名称
  it('按钮有可访问名称', () => {
    const wrapper = mount(UserAvatar)
    expect(wrapper.get('button').attributes('aria-label')).toBe('账户菜单')
  })

  // store 的 avatar getter 已经是展示用地址, 空头像时是 data: 占位图;
  // 模板里再 convertImgUrl 一次会拼成 /data:... 的坏链
  it('空头像使用占位图而不是坏链', () => {
    const store = useUserStore()
    store.userInfo = { id: 1, nickname: '无头像', avatar: '' }

    const wrapper = mount(UserAvatar)
    expect(wrapper.get('img').attributes('src')).toBe(IMG_PLACEHOLDER)
  })

  it('普通头像走缩略图', () => {
    const store = useUserStore()
    store.userInfo = { id: 1, nickname: '阵雨', avatar: 'public/uploaded/a.jpg' }

    const wrapper = mount(UserAvatar)
    expect(wrapper.get('img').attributes('src')).toBe('/api/thumb?name=a.jpg&w=160')
  })
})
