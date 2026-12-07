import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import QueryItem from './QueryItem.vue'

describe('列表筛选器', () => {
  it('标签文字包住控件, 里面的输入框能拿到名称', () => {
    // 回归: 原来 label 和控件是兄弟节点, 读屏停在筛选下拉上只念「组合框」
    const wrapper = mount(QueryItem, {
      props: { label: '类型' },
      slots: { default: '<select><option>全部</option></select>' },
    })

    const label = wrapper.find('label')
    expect(label.exists()).toBe(true)
    expect(label.text()).toContain('类型')
    expect(label.find('select').exists()).toBe(true)
  })
})
