import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { useTagStore } from '@/store'
import Layout from './index.vue'

// 布局里的导航栏 / 头部 / 页签与路由无关, 换成空实现, 只留 RouterView 验证 key
vi.mock('./header/index.vue', () => ({ default: { name: 'AppHeader', template: '<div />' } }))
vi.mock('./sidebar/index.vue', () => ({ default: { name: 'Sidebar', template: '<div />' } }))
vi.mock('./tags/index.vue', () => ({ default: { name: 'AppTags', template: '<div />' } }))
vi.mock('@/router', () => ({ router: { push: vi.fn(), replace: vi.fn() }, resetRouter: vi.fn() }))
vi.mock('@vueuse/core', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, useMediaQuery: () => ref(false) }
})

// 每次重建页面实例都会调用一次
const pageMounts = vi.fn()

const ListPage = defineComponent({
  name: '文章列表',
  setup() {
    pageMounts()
    return () => h('div', { 'data-page': 'list' })
  },
})

const HomePage = defineComponent({
  name: '首页',
  setup: () => () => h('div', { 'data-page': 'home' }),
})

async function mountLayout() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/list', name: '文章列表', component: ListPage, meta: { keepAlive: true, title: '文章列表' } },
      { path: '/home', name: '首页', component: HomePage, meta: { title: '首页' } },
    ],
  })
  await router.push('/list')

  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(Layout, { global: { plugins: [pinia, router] } })
  await router.isReady()
  await flushPromises()
  return { wrapper, router }
}

describe('后台布局', () => {
  beforeEach(() => {
    pageMounts.mockClear()
    window.$loadingBar = { start: vi.fn(), finish: vi.fn(), error: vi.fn() }
  })

  // 列表页把筛选写回 ?tab= 时 fullPath 会变。用 fullPath 做 key 会把整个页面
  // 重建: 已输入的标题、分类等本地筛选被清空, 搜索请求也会发两遍
  it('页内 query 变化不重建页面实例', async () => {
    const { router } = await mountLayout()
    expect(pageMounts).toHaveBeenCalledTimes(1)

    await router.replace('/list?tab=draft')
    await flushPromises()

    expect(pageMounts).toHaveBeenCalledTimes(1)
  })

  // 点菜单 / 刷新页签时通过 aliveKeys 换 key, 仍然要能强制重建
  it('aliveKeys 更新时仍会强制重建页面', async () => {
    await mountLayout()
    expect(pageMounts).toHaveBeenCalledTimes(1)

    const tagStore = useTagStore()
    tagStore.updateAliveKey('文章列表')
    await nextTick()
    await flushPromises()

    expect(pageMounts).toHaveBeenCalledTimes(2)
  })
})
