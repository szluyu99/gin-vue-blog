import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clearReadLater, toggleReadLater } from '@/composables/useReadLater'

import ReadLater from './ReadLater.vue'

const article = { id: 42, title: '一篇文章', img: '/cover.png' }

describe('文章底部「稍后读」', () => {
  beforeEach(() => {
    clearReadLater()
    window.$message = { success: vi.fn(), info: vi.fn() }
  })

  afterEach(() => {
    delete window.$message
  })

  it('点击加入, 再点移出, 文案和 aria-pressed 跟着变', async () => {
    const wrapper = mount(ReadLater, { props: { article } })
    const button = wrapper.find('button')
    expect(button.text()).toContain('稍后读')
    expect(button.attributes('aria-pressed')).toBe('false')

    await button.trigger('click')
    expect(button.text()).toContain('取消稍后读')
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(window.$message.success).toHaveBeenCalledWith('已加入稍后读')

    await button.trigger('click')
    expect(button.text()).toContain('稍后读')
    expect(window.$message.success).toHaveBeenCalledWith('已移出稍后读')
  })

  it('已经在列表里时打开文章, 直接显示取消', () => {
    toggleReadLater(article)
    const wrapper = mount(ReadLater, { props: { article } })

    expect(wrapper.find('button').text()).toContain('取消稍后读')
    expect(wrapper.find('button').attributes('aria-pressed')).toBe('true')
  })
})
