import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import UEmpty from './UEmpty.vue'

describe('空状态', () => {
  it('渲染图标、标题和说明', () => {
    const wrapper = mount(UEmpty, {
      props: { icon: 'i-mdi:magnify', title: '没有结果', description: '换个词试试' },
    })

    expect(wrapper.text()).toContain('没有结果')
    expect(wrapper.text()).toContain('换个词试试')
    expect(wrapper.find('[class*="magnify"]').exists()).toBe(true)
    // 图标带一个轻浮动类, 空页面不至于完全静止
    expect(wrapper.find('.empty-icon').exists()).toBe(true)
  })

  // 弹窗和侧栏的容器窄, 用 compact 收小字号和留白
  it('compact 用更小的字号和留白', () => {
    const normal = mount(UEmpty, { props: { title: '空' } })
    const compact = mount(UEmpty, { props: { title: '空', compact: true } })

    expect(normal.find('div').classes()).toContain('py-16')
    expect(compact.find('div').classes()).toContain('py-8')
    expect(normal.find('p').classes()).toContain('text-lg')
    expect(compact.find('p').classes()).toContain('text-sm')
  })

  it('不传图标或标题时不渲染对应节点', () => {
    const wrapper = mount(UEmpty, { props: { icon: '', description: '只有说明' } })

    expect(wrapper.find('span').exists()).toBe(false)
    expect(wrapper.find('p').text()).toBe('只有说明')
  })

  // 弹窗的结果区是固定高度, 空状态要撑满并垂直居中
  it('fill 撑满父容器并垂直居中', () => {
    const wrapper = mount(UEmpty, { props: { title: '空', fill: true } })

    expect(wrapper.find('div').classes()).toEqual(expect.arrayContaining(['h-full', 'justify-center']))
  })

  // data-* 等属性要透传到根节点, 页面靠它做测试和样式钩子
  it('透传属性到根节点', () => {
    const wrapper = mount(UEmpty, { props: { title: '空' }, attrs: { 'data-empty': 'demo' } })

    expect(wrapper.attributes('data-empty')).toBe('demo')
  })
})
