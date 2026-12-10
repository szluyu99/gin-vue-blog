import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import api from '@/api'
import SeriesPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getSeriesList: vi.fn(),
    getSeriesPage: vi.fn(),
  },
}))

const route = reactive({ query: {} })
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => route,
}))

function mountPage() {
  return mount(SeriesPage, {
    global: {
      stubs: {
        BannerPage: { template: '<div><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a><slot /></a>' },
        UEmpty: { props: ['title'], template: '<p>{{ title }}</p>' },
      },
    },
  })
}

describe('专栏页', () => {
  // 页面在 watch route.query: 不卸载的话, 后面改 query 会同时触发前面用例的页面
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    route.query = {}
    api.getSeriesList.mockReset().mockResolvedValue({
      code: 0,
      data: [{ name: 'Go 进阶', count: 3, cover: '' }],
    })
    api.getSeriesPage.mockReset().mockResolvedValue({
      code: 0,
      data: {
        name: 'Go 进阶',
        articles: [
          { id: 1, title: '系列一', desc: '', created_at: '2026-01-01T00:00:00Z', img: '' },
          { id: 2, title: '系列二', desc: '', created_at: '2026-01-02T00:00:00Z', img: '' },
        ],
      },
    })
  })

  it('不带专栏名时列出全部专栏和文章数', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(api.getSeriesList).toHaveBeenCalled()
    expect(api.getSeriesPage).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('共 1 个专栏')
    expect(wrapper.text()).toContain('Go 进阶')
    expect(wrapper.text()).toContain('3 篇')
  })

  it('带专栏名时按阅读顺序列出文章', async () => {
    route.query = { name: 'Go 进阶' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(api.getSeriesPage).toHaveBeenCalledWith('Go 进阶')
    expect(wrapper.text()).toContain('2 篇')
    const items = wrapper.findAll('ol li')
    expect(items).toHaveLength(2)
    expect(items[0].text()).toContain('系列一')
    expect(items[1].text()).toContain('系列二')
    // 单专栏 RSS: 地址带 series, 读者可以只订这个系列
    const feed = wrapper.find('a[href="/rss.xml?series=Go%20%E8%BF%9B%E9%98%B6"]')
    expect(feed.exists()).toBe(true)
    expect(feed.text()).toContain('订阅本专栏')
  })

  it('同一页内切换专栏会重新加载', async () => {
    route.query = { name: 'Go 进阶' }
    mountPage()
    await vi.waitFor(() => expect(api.getSeriesPage).toHaveBeenCalledTimes(1))

    route.query = { name: 'Vue 实战' }
    await vi.waitFor(() => expect(api.getSeriesPage).toHaveBeenCalledTimes(2))
    expect(api.getSeriesPage).toHaveBeenLastCalledWith('Vue 实战')
  })

  it('接口失败显示重试, 重试成功后恢复列表', async () => {
    api.getSeriesList.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))
    expect(wrapper.text()).toContain('加载失败')

    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).toContain('Go 进阶')
  })
})
