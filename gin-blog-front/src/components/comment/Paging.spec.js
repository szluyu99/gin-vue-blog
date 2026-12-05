import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import Paging from './Paging.vue'

function mountPaging(pageTotal, current) {
  return mount(Paging, { props: { pageTotal, current } })
}

// 页码按钮没有 aria-label, 上一页/下一页有, 这样可以分开取
function pageButtons(wrapper) {
  return wrapper.findAll('button:not([aria-label])')
}

describe('评论回复分页', () => {
  it('页数少时把页码全部列出来', () => {
    const wrapper = mountPaging(5, 3)

    expect(pageButtons(wrapper).map(b => b.text())).toEqual(['1', '2', '3', '4', '5'])
    expect(wrapper.text()).not.toContain('…')
    expect(wrapper.find('button[aria-current="page"]').text()).toBe('3')
  })

  // 回归: 以前超过 5 页就只剩上一页/下一页, 中间页码完全消失
  it('页数多时保留首页、末页和当前页附近, 中间显示省略号', () => {
    const wrapper = mountPaging(20, 10)

    expect(pageButtons(wrapper).map(b => b.text())).toEqual(['1', '9', '10', '11', '20'])
    expect(wrapper.text().match(/…/g)).toHaveLength(2)
  })

  it('点页码和上下页都会抛出目标页', async () => {
    const wrapper = mountPaging(20, 10)

    await pageButtons(wrapper)[1].trigger('click')
    expect(wrapper.emitted('changeCurrent')[0]).toEqual([9])

    await wrapper.find('button[aria-label="上一页"]').trigger('click')
    expect(wrapper.emitted('changeCurrent')[1]).toEqual([9])

    await wrapper.find('button[aria-label="下一页"]').trigger('click')
    expect(wrapper.emitted('changeCurrent')[2]).toEqual([11])
  })

  it('第一页不显示上一页, 最后一页不显示下一页', () => {
    const first = mountPaging(10, 1)
    expect(first.find('button[aria-label="上一页"]').isVisible()).toBe(false)
    expect(first.find('button[aria-label="下一页"]').isVisible()).toBe(true)

    const last = mountPaging(10, 10)
    expect(last.find('button[aria-label="上一页"]').isVisible()).toBe(true)
    expect(last.find('button[aria-label="下一页"]').isVisible()).toBe(false)
  })
})
