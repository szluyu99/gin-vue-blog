import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import UCardListSkeleton from './UCardListSkeleton.vue'
import USkeleton from './USkeleton.vue'

describe('骨架屏', () => {
  it('行数骨架按标题 + 行数铺占位, 用流光而不是整块呼吸', () => {
    const wrapper = mount(USkeleton, { props: { rows: 3 } })

    expect(wrapper.findAll('.skeleton-bar')).toHaveLength(4)
    expect(wrapper.classes()).not.toContain('animate-pulse')
    expect(wrapper.attributes('aria-busy')).toBe('true')
  })

  it('不要标题时只渲染内容行', () => {
    const wrapper = mount(USkeleton, { props: { rows: 2, title: false } })
    expect(wrapper.findAll('.skeleton-bar')).toHaveLength(2)
  })

  it('卡片骨架按每张卡片的标题 / 来源 / 行数铺占位', () => {
    const wrapper = mount(UCardListSkeleton, { props: { count: 2, lines: 2, label: '正在搜索' } })

    // 每张卡片: 标题 + 来源 + 2 行
    expect(wrapper.findAll('.skeleton-bar')).toHaveLength(8)
    expect(wrapper.attributes('aria-busy')).toBe('true')
    expect(wrapper.find('.sr-only').text()).toBe('正在搜索')
  })
})
