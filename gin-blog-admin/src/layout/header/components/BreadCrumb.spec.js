import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import BreadCrumb from './BreadCrumb.vue'

const matched = [
  { path: '/article', meta: { title: '文章管理' } },
  { path: '/article/list', meta: { title: '文章列表' } },
]

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => ({ matched }),
}))

function mountCrumb() {
  return mount(BreadCrumb, {
    global: {
      stubs: {
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  })
}

describe('面包屑', () => {
  // 原先是给 NBreadcrumbItem 挂 @click, 渲染成 span: 不可聚焦, 也没有地址
  it('每一层都是带地址的链接, 当前页标记 aria-current', () => {
    const wrapper = mountCrumb()
    const links = wrapper.findAll('a')

    expect(links.map(a => a.attributes('href'))).toEqual(['/article', '/article/list'])
    expect(links[0].attributes('aria-current')).toBeUndefined()
    expect(links[1].attributes('aria-current')).toBe('page')
    expect(wrapper.text()).toContain('文章列表')
  })
})
