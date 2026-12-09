import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SeriesNav from './SeriesNav.vue'

const articles = [
  { id: 11, title: '系列一' },
  { id: 12, title: '系列二' },
  { id: 13, title: '系列三' },
]

function mountNav(props = {}) {
  return mount(SeriesNav, {
    props: { series: 'Go 进阶', articles, currentId: 12, ...props },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('文章专栏目录', () => {
  it('列出同专栏文章, 当前篇高亮并标成 aria-current', () => {
    const wrapper = mountNav()

    expect(wrapper.text()).toContain('专栏 · Go 进阶')
    expect(wrapper.text()).toContain('2 / 3')
    expect(wrapper.findAll('a')).toHaveLength(3)
    expect(wrapper.findAll('a').map(a => a.attributes('href'))).toEqual([
      '/article/11',
      '/article/12',
      '/article/13',
    ])

    const current = wrapper.findAll('a')[1]
    expect(current.attributes('aria-current')).toBe('page')
    expect(current.classes()).toContain('text-primary')
    expect(wrapper.findAll('a')[0].attributes('aria-current')).toBeUndefined()
  })

  it('只有一篇或没有专栏时不渲染', () => {
    expect(mountNav({ articles: [articles[0]] }).find('nav').exists()).toBe(false)
    expect(mountNav({ series: '' }).find('nav').exists()).toBe(false)
  })
})
