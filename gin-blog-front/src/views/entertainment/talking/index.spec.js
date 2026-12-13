import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import TalkPage from './index.vue'

// 能力开关: 默认是有后端的动态站, 单条用例切成静态站
const caps = vi.hoisted(() => ({ auth: true, comment: true, reaction: true }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))
function asStatic(fn) {
  Object.assign(caps, { auth: false, comment: false, reaction: false })
  return Promise.resolve().then(fn).finally(() => Object.assign(caps, { auth: true, comment: true, reaction: true }))
}

vi.mock('@/api', () => ({
  default: {
    getTalks: vi.fn(),
  },
}))

const routeState = vi.hoisted(() => ({ query: {} }))
const routerMock = vi.hoisted(() => ({ replace: vi.fn() }))

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => routerMock,
}))

const scrollTo = vi.fn()
vi.stubGlobal('scrollTo', scrollTo)

const talks = [
  { id: 1, content: '普通说说', nickname: '博主', avatar: 'a.png', is_top: false, comment_count: 0, created_at: '2026-09-05T00:00:00Z' },
  { id: 2, content: '置顶说说', nickname: '博主', avatar: 'a.png', is_top: true, comment_count: 3, created_at: '2026-09-06T00:00:00Z' },
]

function mountPage() {
  return mount(TalkPage, {
    global: {
      stubs: {
        BannerPage: { props: ['loading'], template: '<div :data-loading="String(loading)"><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  })
}

describe('说说列表页', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    routeState.query = {}
    routerMock.replace.mockReset()
    api.getTalks.mockReset().mockResolvedValue({
      code: 0,
      data: { page_data: talks.map(e => ({ ...e })), total: 2 },
    })
  })

  // 静态站没有评论, 「0 条评论」会误导人以为没人评论
  it('没有评论能力时不显示评论数', () => asStatic(async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.text()).toContain('置顶说说')
    expect(wrapper.text()).not.toContain('条评论')
  }))

  it('加载并渲染说说, 带评论数和置顶标记', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(api.getTalks).toHaveBeenCalledWith({ page_num: 1, page_size: 10 })
    expect(wrapper.text()).toContain('共 2 条说说')
    expect(wrapper.text()).toContain('普通说说')
    expect(wrapper.text()).toContain('置顶说说')
    expect(wrapper.text()).toContain('置顶')
    expect(wrapper.text()).toContain('3 条评论')

    const links = wrapper.findAll('a')
    expect(links[0].attributes('href')).toBe('/talk/1')
    expect(links[1].attributes('href')).toBe('/talk/2')
  })

  // 说说是动态流, 一周内用相对时间更像社交产品
  it('最近的说说显示相对时间', async () => {
    api.getTalks.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...talks[0], created_at: new Date().toISOString() }], total: 1 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.text()).toContain('刚刚')
  })

  it('地址栏带 page 时直接从那一页开始, 翻页写回地址', async () => {
    routeState.query = { page: '2' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getTalks).toHaveBeenCalledWith({ page_num: 2, page_size: 10 }))

    wrapper.vm.current = 3
    await vi.waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith({ query: { page: '3' } }))
  })

  it('翻页失败时显示失败提示, 隐藏上一页内容和分页', async () => {
    api.getTalks.mockResolvedValue({ code: 0, data: { page_data: talks.map(e => ({ ...e })), total: 12 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageCount).toBe(2))
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(true)

    api.getTalks.mockRejectedValue(new Error('boom'))
    wrapper.vm.current = 2
    await wrapper.vm.getTalks()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('普通说说')
    expect(wrapper.text()).not.toContain('共 12 条说说')
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(false)
  })

  // 重试时先清 loadError 会让上一页内容顶着新页码重新出现
  it('重试过程中保持失败提示, 不把上一页内容当成新页', async () => {
    api.getTalks.mockResolvedValue({ code: 0, data: { page_data: talks.map(e => ({ ...e })), total: 12 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageCount).toBe(2))

    api.getTalks.mockRejectedValueOnce(new Error('boom'))
    wrapper.vm.current = 2
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getTalks.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.get('[role="alert"] button').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('普通说说')
    expect(wrapper.text()).not.toContain('共 12 条说说')

    resolveRetry({
      code: 0,
      data: { page_data: [{ ...talks[0], id: 9, content: '第二页说说' }], total: 12 },
    })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).toContain('第二页说说')
    expect(wrapper.text()).not.toContain('普通说说')
  })

  // 首屏就失败、列表为空时, 重试不能因为 loading=true 被骨架屏整体盖掉
  it('首屏失败后重试保持失败提示, 不换成骨架屏', async () => {
    api.getTalks.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getTalks.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.get('[role="alert"] button').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.find('[data-loading]').attributes('data-loading')).toBe('false')

    resolveRetry({ code: 0, data: { page_data: [], total: 0 } })
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
  })

  it('接口失败时 loading 复位并显示加载失败', async () => {
    api.getTalks.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('还没有说说')
  })

  it('快速翻页时慢回来的旧页不会盖掉新页', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    let resolveOld
    api.getTalks
      .mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
      .mockResolvedValueOnce({ code: 0, data: { page_data: [{ ...talks[0], id: 3 }], total: 30 } })

    wrapper.vm.current = 2
    await wrapper.vm.$nextTick()
    wrapper.vm.current = 3
    await vi.waitFor(() => expect(wrapper.vm.list[0]?.id).toBe(3))

    resolveOld({ code: 0, data: { page_data: [{ ...talks[0], id: 2 }], total: 30 } })
    await new Promise(r => setTimeout(r))
    expect(wrapper.vm.list[0].id).toBe(3)
    expect(wrapper.vm.loading).toBe(false)
  })
})
