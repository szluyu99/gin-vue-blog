import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import BreadCrumb from './BreadCrumb.vue'

const routeState = vi.hoisted(() => ({ matched: [], fullPath: '' }))

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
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

const staticMatched = [
  { path: '/article', meta: { title: '文章管理' } },
  { path: '/article/list', meta: { title: '文章列表' } },
]

describe('面包屑', () => {
  beforeEach(() => {
    routeState.matched = staticMatched
    routeState.fullPath = '/article/list'
  })

  // 原先是给 NBreadcrumbItem 挂 @click, 渲染成 span: 不可聚焦, 也没有地址
  it('每一层都是带地址的链接, 当前页标记 aria-current', () => {
    const wrapper = mountCrumb()
    const links = wrapper.findAll('a')

    expect(links.map(a => a.attributes('href'))).toEqual(['/article', '/article/list'])
    expect(links[0].attributes('aria-current')).toBeUndefined()
    expect(links[1].attributes('aria-current')).toBe('page')
    expect(wrapper.text()).toContain('文章列表')
  })

  // 回归: 路由记录的 path 是模板 /article/write/:id, 直接当链接会跳到字面量
  // ':id', 写文章页按 ':id' 拉取文章失败
  it('带参数的路由层使用当前完整地址', () => {
    routeState.matched = [
      { path: '/article', meta: { title: '文章管理' } },
      { path: '/article/write/:id', meta: { title: '修改文章' } },
    ]
    routeState.fullPath = '/article/write/5'

    const links = mountCrumb().findAll('a')

    expect(links.map(a => a.attributes('href'))).toEqual(['/article', '/article/write/5'])
    expect(links[1].attributes('href')).not.toContain(':id')
  })
})
