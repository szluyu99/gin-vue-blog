import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { resetHotArticlesCache } from '@/composables/useHotArticles'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import HotList from './HotList.vue'

const caps = vi.hoisted(() => ({ liveStats: true, feed: true, scopedFeed: true, feedUrl: '/rss.xml' }))
vi.mock('@/data/capabilities', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))

vi.mock('@/api', () => ({
  default: { getHotArticles: vi.fn() },
}))

const stubs = {
  RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
}

function mountList() {
  return mount(HotList, { global: { stubs } })
}

const hotList = [
  { id: 3, title: '三十次', view_count: 30 },
  { id: 1, title: '十次', view_count: 10 },
]

describe('热门文章', () => {
  beforeEach(() => {
    resetHotArticlesCache()
    api.getHotArticles.mockReset()
  })

  // 榜单里读过的给一个小对勾, 不占宽度
  it('读过的热门文章标出已读', async () => {
    clearReadHistory()
    recordReadHistory({ id: 3, title: '三十次' })
    api.getHotArticles.mockResolvedValue({ code: 0, data: hotList })
    const wrapper = mountList()
    await vi.waitFor(() => expect(wrapper.findAll('li')).toHaveLength(2))

    expect(wrapper.findAll('li')[0].find('[aria-label="已读"]').exists()).toBe(true)
    expect(wrapper.findAll('li')[1].find('[aria-label="已读"]').exists()).toBe(false)
  })

  it('按接口顺序渲染排名和阅读数', async () => {
    api.getHotArticles.mockResolvedValue({ code: 0, data: hotList })
    const wrapper = mountList()
    await vi.waitFor(() => expect(wrapper.findAll('li')).toHaveLength(2))

    // 用接口给的顺序, 不在前端重新排序
    expect(wrapper.findAll('li')[0].text()).toContain('三十次')
    expect(wrapper.findAll('li')[0].text()).toContain('30')
    expect(wrapper.findAll('li')[1].text()).toContain('十次')
    // 第一名用强调色
    expect(wrapper.findAll('li')[0].find('span').classes()).toContain('text-accent')
    expect(wrapper.find('a').attributes('href')).toBe('/article/3')
    expect(api.getHotArticles).toHaveBeenCalledWith({ limit: 5 })
  })

  it('没有阅读数据时整块不渲染', async () => {
    api.getHotArticles.mockResolvedValue({ code: 0, data: [] })
    const wrapper = mountList()
    await vi.waitFor(() => expect(api.getHotArticles).toHaveBeenCalled())
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.card-view').exists()).toBe(false)
  })

  // 榜单在同一会话里是同一份: 连续读几篇文章不该每篇都请求
  it('同一会话里多次挂载只请求一次', async () => {
    api.getHotArticles.mockResolvedValue({ code: 0, data: hotList })
    const first = mountList()
    await vi.waitFor(() => expect(first.findAll('li')).toHaveLength(2))

    const second = mountList()
    await vi.waitFor(() => expect(second.findAll('li')).toHaveLength(2))
    expect(api.getHotArticles).toHaveBeenCalledTimes(1)
  })

  // 新部署 / 接口挂了: 侧栏少一个卡片, 不能因为榜单把文章页弄崩
  it('接口失败时静默隐藏', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    api.getHotArticles.mockRejectedValue(new Error('boom'))
    const wrapper = mountList()
    await vi.waitFor(() => expect(api.getHotArticles).toHaveBeenCalled())
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.card-view').exists()).toBe(false)
    spy.mockRestore()
  })
})

// 静态站的阅读数停在导出那一刻: 只保留排名, 不显示数字
describe('热门文章的阅读数', () => {
  beforeEach(() => {
    resetHotArticlesCache()
    api.getHotArticles.mockReset().mockResolvedValue({ code: 0, data: hotList })
  })

  it('静态站只显示排名, 不显示阅读数', async () => {
    caps.liveStats = false
    try {
      const wrapper = mountList()
      await vi.waitFor(() => expect(wrapper.findAll('li')).toHaveLength(2))
      expect(wrapper.find('[aria-label$="次阅读"]').exists()).toBe(false)
      expect(wrapper.findAll('li')[0].text()).toContain('三十次')
    }
    finally {
      caps.liveStats = true
    }
  })
})
