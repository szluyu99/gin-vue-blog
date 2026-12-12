import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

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
  })

  it('列出保存在浏览器里的文章和加入时间', () => {
    toggleReadLater({ id: 1, title: '第一篇', img: '/a.png' })
    toggleReadLater({ id: 2, title: '第二篇' })

    const wrapper = mountPage()
    expect(wrapper.text()).toContain('共 2 篇，只保存在当前浏览器')
    expect(wrapper.text()).toContain('第一篇')
    expect(wrapper.text()).toContain('第二篇')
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
})
