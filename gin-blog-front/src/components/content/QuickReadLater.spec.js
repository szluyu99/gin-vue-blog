import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { clearReadLater, hasReadLater } from '@/composables/useReadLater'

import QuickReadLater from './QuickReadLater.vue'

const article = { id: 1, title: '第一篇', img: '/a.png' }

function mountButton(props = {}) {
  return mount(QuickReadLater, { props: { article, ...props } })
}

describe('列表卡片的稍后读按钮', () => {
  beforeEach(() => {
    clearReadLater()
    window.$message = { success: vi.fn() }
  })

  it('点击加入, 再点移出, 状态和提示同步', async () => {
    const wrapper = mountButton()
    const button = wrapper.find('button')

    expect(button.attributes('aria-pressed')).toBe('false')
    expect(button.attributes('aria-label')).toBe('稍后读：第一篇')

    await button.trigger('click')
    expect(hasReadLater(1)).toBe(true)
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.attributes('aria-label')).toBe('移出稍后读：第一篇')
    expect(window.$message.success).toHaveBeenCalledWith('已加入稍后读')

    await button.trigger('click')
    expect(hasReadLater(1)).toBe(false)
    expect(window.$message.success).toHaveBeenLastCalledWith('已移出稍后读')
    delete window.$message
  })

  it('已经在稍后读里的文章打开时就是选中状态', () => {
    const wrapper = mountButton()
    wrapper.find('button').trigger('click')

    const again = mountButton()
    expect(again.find('button').attributes('aria-pressed')).toBe('true')
    expect(again.find('button').attributes('aria-label')).toBe('移出稍后读：第一篇')
    delete window.$message
  })
})
