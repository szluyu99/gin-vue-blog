import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { clearReadLater, toggleReadLater } from '@/composables/useReadLater'

import Later from './Later.vue'

function mountPage() {
  return mount(Later, {
    global: {
      stubs: {
        BannerPage: { props: ['title'], template: '<div><h1>{{ title }}</h1><slot /></div>' },
        UEmpty: { props: ['title'], template: '<div data-empty>{{ title }}</div>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  })
}

describe('稍后读页面', () => {
  beforeEach(() => {
    clearReadLater()
    clearReadHistory()
  })

  it('列出保存在浏览器里的文章和加入时间', () => {
    toggleReadLater({ id: 1, title: '第一篇', img: '/a.png' })
    toggleReadLater({ id: 2, title: '第二篇' })

    const wrapper = mountPage()
    expect(wrapper.text()).toContain('2 篇，只保存在当前浏览器')
    expect(wrapper.text()).toContain('第一篇')
    expect(wrapper.text()).toContain('第二篇')
    // 按日期分组, 刚加入的都在「今天」
    expect(wrapper.text()).toContain('今天')
    expect(wrapper.find('a[href="/article/1"]').exists()).toBe(true)
  })

  it('点右侧的 × 移出, 清空后显示空状态', async () => {
    toggleReadLater({ id: 1, title: '第一篇' })
    const wrapper = mountPage()

    await wrapper.find('button[aria-label="移出稍后读：第一篇"]').trigger('click')
    expect(wrapper.text()).not.toContain('第一篇')
    expect(wrapper.find('[data-empty]').text()).toContain('还没有稍后读的文章')
  })

  it('没有内容时直接给空状态', () => {
    const wrapper = mountPage()
    expect(wrapper.find('[data-empty]').text()).toContain('还没有稍后读的文章')
  })

  // 最近阅读是自动记录的, 和稍后读分开两个标签, 支持一键清空
  it('切到最近阅读显示自动记录的文章, 可以清空', async () => {
    recordReadHistory({ id: 3, title: '读过的文章' })
    const wrapper = mountPage()

    await wrapper.find('[data-tab="history"]').trigger('click')
    expect(wrapper.text()).toContain('读过的文章')
    expect(wrapper.text()).toContain('读过')

    window.$message = { success: vi.fn() }
    const clear = wrapper.findAll('button').find(b => b.text().includes('清空历史'))
    await clear.trigger('click')
    expect(wrapper.find('[data-empty]').text()).toContain('还没有阅读记录')
    expect(window.$message.success).toHaveBeenCalledWith('已清空阅读历史')
    delete window.$message
  })
})
