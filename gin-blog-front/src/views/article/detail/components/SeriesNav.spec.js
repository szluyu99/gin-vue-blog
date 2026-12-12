import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'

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
    // 标题链到整个专栏页, 长系列可以离开当前文章按顺序读
    expect(wrapper.find('p a').attributes('href')).toBe(`/series?name=${encodeURIComponent('Go 进阶')}`)
    const links = wrapper.findAll('ol a')
    expect(links).toHaveLength(3)
    expect(links.map(a => a.attributes('href'))).toEqual([
      '/article/11',
      '/article/12',
      '/article/13',
    ])

    const current = links[1]
    expect(current.attributes('aria-current')).toBe('page')
    expect(current.classes()).toContain('text-primary')
    expect(links[0].attributes('aria-current')).toBeUndefined()
  })

  // 系列文章常从头读到尾, 读过的打个勾, 当前这篇不用标
  it('读过的同专栏文章打勾', () => {
    clearReadHistory()
    recordReadHistory({ id: 11, title: '系列一' })
    const links = mountNav().findAll('ol a')

    expect(links[0].text()).toContain('已读')
    expect(links[1].text()).not.toContain('已读')
    expect(links[2].text()).not.toContain('已读')
    clearReadHistory()
  })

  it('只有一篇或没有专栏时不渲染', () => {
    expect(mountNav({ articles: [articles[0]] }).find('nav').exists()).toBe(false)
    expect(mountNav({ series: '' }).find('nav').exists()).toBe(false)
  })
})
