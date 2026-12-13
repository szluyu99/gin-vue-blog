import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import api from '@/api'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { useAppStore } from '@/store'
import { clearPosition, savePosition } from '@/utils/readingProgress'

import SeriesPage from './index.vue'

const caps = vi.hoisted(() => ({ scopedFeed: true, feed: true, liveStats: true, feedUrl: '/rss.xml' }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))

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
        BannerPage: { name: 'BannerPage', props: ['label', 'title', 'loading'], template: '<div><slot /></div>' },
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
    setActivePinia(createPinia())
    clearReadHistory()
    route.query = {}
    // meta 工具直接写 document.head: 每个用例从干净的标题 / 全站订阅声明开始
    document.head.innerHTML = '<title>旧标题</title><link rel="alternate" type="application/rss+xml" title="RSS" href="/rss.xml">'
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

  // 专栏页以前直接借用分类页的封面, 后台「页面管理」里没法给专栏单独配图;
  // 老部署没有 label=series 的记录时要继续用分类封面, 不能只剩渐变底色
  it('专栏页优先用自己的封面配置, 没有时退回分类封面', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    const banner = wrapper.findComponent({ name: 'BannerPage' })
    expect(banner.props('label')).toBe('category')

    useAppStore().page_list = [{ id: 13, label: 'series', cover: '/images/page/category.webp' }]
    await wrapper.vm.$nextTick()
    expect(banner.props('label')).toBe('series')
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
    const feed = wrapper.find('a[href="/rss.xml?series=Go+%E8%BF%9B%E9%98%B6"]')
    expect(feed.exists()).toBe(true)
    expect(feed.text()).toContain('订阅本专栏')
  })

  // 专栏页也标出读过的, 和文章底部的同专栏目录一致
  it('专栏页标出读过的文章', async () => {
    route.query = { name: 'Go 进阶' }
    recordReadHistory({ id: 1, title: '系列一' })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    const items = wrapper.findAll('ol li')
    expect(items[0].text()).toContain('已读')
    expect(items[1].text()).not.toContain('已读')
    // 标题旁显示这个专栏的阅读进度
    expect(wrapper.text()).toContain('已读 1 / 2 篇')
  })

  // 读到一半的专栏文章显示进度
  it('读到一半的专栏文章显示进度', async () => {
    route.query = { name: 'Go 进阶' }
    recordReadHistory({ id: 1, title: '系列一' })
    savePosition(1, 42)
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.findAll('ol li')[0].text()).toContain('读到 42%')
    clearPosition(1)
  })

  // 一篇都没读时只显示总篇数, 不出现 0
  it('没读过时不显示专栏进度', async () => {
    route.query = { name: 'Go 进阶' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.text()).toContain('2 篇')
    expect(wrapper.text()).not.toContain('已读 0')
  })

  // 路由只给了通用的「专栏」标题, 具体专栏要靠页面自己补标题 / 分享信息 / canonical
  it('把当前专栏写进标题、分享信息、canonical 和 RSS 自动发现', async () => {
    route.query = { name: 'Go 进阶' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(document.title).toBe('专栏 - Go 进阶'))

    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content'))
      .toBe('Go 进阶 专栏里的系列文章')
    // 空格编码成 +, 与后端 sitemap / 爬虫快照一致
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href'))
      .toBe(`${window.location.origin}/series?name=Go+%E8%BF%9B%E9%98%B6`)
    const feed = document.head.querySelector('link[rel="alternate"][type="application/rss+xml"]')
    // 订阅地址同样用 + 编码, 和后端 sitemap / RSS self 链接一致
    expect(feed?.getAttribute('href')).toBe('/rss.xml?series=Go+%E8%BF%9B%E9%98%B6')
    expect(feed?.getAttribute('title')).toBe('Go 进阶订阅')

    wrapper.unmount()
    expect(feed?.getAttribute('href')).toBe('/rss.xml')
  })

  it('同一页内切换专栏会重新加载', async () => {
    route.query = { name: 'Go 进阶' }
    mountPage()
    await vi.waitFor(() => expect(api.getSeriesPage).toHaveBeenCalledTimes(1))

    route.query = { name: 'Vue 实战' }
    await vi.waitFor(() => expect(api.getSeriesPage).toHaveBeenCalledTimes(2))
    expect(api.getSeriesPage).toHaveBeenLastCalledWith('Vue 实战')
  })

  // 快速切换时请求可能乱序返回: 旧专栏的文章不能盖掉新专栏 (标题却是新专栏)
  it('快速切换专栏时只认最后一次请求', async () => {
    let resolveA
    let resolveB
    const pendingA = new Promise((resolve) => {
      resolveA = resolve
    })
    const pendingB = new Promise((resolve) => {
      resolveB = resolve
    })
    api.getSeriesPage.mockReset()
      .mockReturnValueOnce(pendingA)
      .mockReturnValueOnce(pendingB)

    route.query = { name: 'Go 进阶' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getSeriesPage).toHaveBeenCalledTimes(1))

    route.query = { name: 'Vue 实战' }
    await vi.waitFor(() => expect(api.getSeriesPage).toHaveBeenCalledTimes(2))

    resolveB({ code: 0, data: { name: 'Vue 实战', articles: [{ id: 2, title: '新专栏文章', desc: '', created_at: '2026-01-02T00:00:00Z', img: '' }] } })
    await vi.waitFor(() => expect(wrapper.text()).toContain('新专栏文章'))

    // 旧请求后到, 结果直接丢掉, 不覆盖已经显示的新专栏
    resolveA({ code: 0, data: { name: 'Go 进阶', articles: [{ id: 1, title: '旧专栏文章', desc: '', created_at: '2026-01-01T00:00:00Z', img: '' }] } })
    await flushPromises()
    expect(wrapper.text()).not.toContain('旧专栏文章')
    expect(wrapper.text()).toContain('新专栏文章')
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

// 范围订阅只有后端能生成: 静态站上不给入口, 也不改写页面上的全站订阅声明
describe('专栏页的订阅', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    route.query = { name: 'Go 进阶' }
    document.head.innerHTML = '<link rel="alternate" type="application/rss+xml" title="RSS" href="/blog/rss.xml">'
    api.getSeriesList.mockReset().mockResolvedValue({ code: 0, data: [] })
    api.getSeriesPage.mockReset().mockResolvedValue({ code: 0, data: { name: 'Go 进阶', articles: [] } })
  })

  it('没有范围订阅时不显示入口, 也不动全站订阅声明', async () => {
    caps.scopedFeed = false
    try {
      const wrapper = mountPage()
      await vi.waitFor(() => expect(api.getSeriesPage).toHaveBeenCalled())
      await flushPromises()
      expect(wrapper.find('a[href*="rss.xml"]').exists()).toBe(false)
      const feed = () => document.head.querySelector('link[rel="alternate"][type="application/rss+xml"]')
      expect(feed()?.getAttribute('href')).toBe('/blog/rss.xml')
      wrapper.unmount()
      expect(feed()?.getAttribute('href')).toBe('/blog/rss.xml')
    }
    finally {
      caps.scopedFeed = true
    }
  })
})
