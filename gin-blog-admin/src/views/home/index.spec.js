import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import api from '@/api'
import { useUserStore } from '@/store'
import HomePage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getHomeInfo: vi.fn(),
    getUserInfo: vi.fn().mockResolvedValue({ code: 0, data: {} }),
    // 仪表盘各块用的都是现成的列表接口, 没有新增后端接口
    getComments: vi.fn(),
    getMessages: vi.fn(),
    getArticles: vi.fn(),
    getCategorys: vi.fn(),
    getLoginLogs: vi.fn(),
    getOnlineUsers: vi.fn(),
  },
}))

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRouter: () => ({ push: vi.fn() }),
}))

// RouterLink 要能解析 to 才渲染得出 href, 给一个最小的内存路由
const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
})

const page = (total, list = []) => ({ code: 0, data: { total, page_data: list } })

const homeInfo = { view_count: 10, user_count: 2, article_count: 4, message_count: 6, favorite_count: 8 }

function mountPage() {
  return mount(HomePage, {
    global: {
      plugins: [router],
      stubs: { AppPage: { template: '<div><slot /></div>' } },
    },
  })
}

describe('后台首页', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getHomeInfo.mockReset().mockResolvedValue({ code: 0, data: { ...homeInfo } })
    api.getComments.mockReset().mockResolvedValue(page(2))
    api.getMessages.mockReset().mockResolvedValue(page(1))
    api.getArticles.mockReset().mockResolvedValue(page(0))
    api.getCategorys.mockReset().mockResolvedValue(page(0))
    api.getLoginLogs.mockReset().mockResolvedValue(page(0))
    api.getOnlineUsers.mockReset().mockResolvedValue({ code: 0, data: [] })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
  })

  // 页面在 KeepAlive 里: 从评论 / 留言页处理完待办切回来时要重新拉数据
  it('keep-alive 再次激活时刷新首页数据', async () => {
    const Host = {
      components: { HomePage },
      template: '<KeepAlive><HomePage v-if="show" /></KeepAlive>',
      data: () => ({ show: true }),
    }
    const wrapper = mount(Host, {
      global: {
        plugins: [router],
        stubs: { AppPage: { template: '<div><slot /></div>' } },
      },
    })
    await vi.waitFor(() => expect(wrapper.findComponent(HomePage).vm.loading).toBe(false))
    expect(api.getHomeInfo).toHaveBeenCalledTimes(1)

    wrapper.vm.show = false
    await flushPromises()
    wrapper.vm.show = true
    await vi.waitFor(() => expect(api.getHomeInfo).toHaveBeenCalledTimes(2))
  })

  // 待处理项 / 最新文章原来是 div + router.push: 不可聚焦, 也没法中键新开或复制链接
  it('待处理项和最新文章渲染成带地址的链接', async () => {
    api.getArticles.mockImplementation(({ is_delete: deleted }) => Promise.resolve(
      deleted ? page(3) : page(0, [{ id: 7, title: '第一篇', status: 1, created_at: '2026-01-01' }]),
    ))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    const hrefs = wrapper.findAll('a').map(a => a.attributes('href'))
    // 数字是按筛选条件统计的, 链接要带上同一个 tab, 点进去才能看到这批数据
    expect(hrefs).toContain('/message/comment?tab=not_review')
    expect(hrefs).toContain('/message/leave-msg?tab=not_review')
    expect(hrefs).toContain('/article/list?tab=delete')
    expect(hrefs).toContain('/article/write/7')
    expect(hrefs).toContain('/log/login')
  })

  it('挂载后填充统计数据', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.homeInfo.view_count).toBe(10))

    expect(wrapper.vm.homeInfo.article_count).toBe(4)
    expect(wrapper.vm.homeInfo.favorite_count).toBe(8)
    expect(wrapper.text()).toContain('收藏量')
  })

  // 定时文章不占「文章量」, 单独给一张待发布卡片
  it('待发布卡片显示定时文章数', async () => {
    api.getHomeInfo.mockResolvedValue({ code: 0, data: { ...homeInfo, scheduled_count: 3 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.homeInfo.scheduled_count).toBe(3))

    const card = wrapper.findAll('.n-statistic').find(c => c.text().includes('待发布'))
    expect(card).toBeTruthy()
    expect(card.text()).toContain('3')
  })

  // 能对应到列表页的统计数字做成链接, 点进去看到的就是同一批数据
  it('有对应列表页的统计卡片渲染成链接', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.homeInfo.view_count).toBe(10))

    const linkOf = href => wrapper.findAll('a').find(a => a.attributes('href') === href)
    expect(linkOf('/article/list?tab=public')?.text()).toContain('文章量')
    expect(linkOf('/article/list?tab=scheduled')?.text()).toContain('待发布')
    expect(linkOf('/user/list')?.text()).toContain('用户量')
    expect(linkOf('/message/leave-msg')?.text()).toContain('留言量')
    // 收藏量点进去就是按收藏量排序的文章列表
    expect(linkOf('/article/list?sort=favorite')?.text()).toContain('收藏量')

    // 访问量没有对应的列表页, 保持普通卡片
    const plain = wrapper.findAll('.n-statistic').find(c => c.text().includes('访问量'))
    expect(plain.find('a').exists()).toBe(false)
  })

  // 刷新在途时连点只发一轮, 否则后一次请求的结果/失败数会把前一次盖成中间态
  it('刷新在途时连点只发一轮请求, 完成后再点能继续刷新', async () => {
    let resolveHome
    api.getHomeInfo.mockReset().mockReturnValue(new Promise((r) => {
      resolveHome = r
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getHomeInfo).toHaveBeenCalledTimes(1))

    wrapper.vm.refresh()
    wrapper.vm.refresh()
    await flushPromises()
    expect(api.getHomeInfo).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.refreshing).toBe(true)

    resolveHome({ code: 0, data: { ...homeInfo } })
    await vi.waitFor(() => expect(wrapper.vm.refreshing).toBe(false))
    expect(wrapper.vm.loadError).toBe(false)

    api.getHomeInfo.mockResolvedValue({ code: 0, data: { ...homeInfo } })
    await wrapper.vm.refresh()
    expect(api.getHomeInfo).toHaveBeenCalledTimes(2)
  })

  it('接口失败或返回空数据时统计不会变成 null', async () => {
    api.getHomeInfo.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getHomeInfo).toHaveBeenCalled())
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.homeInfo).toMatchObject({ view_count: 0 })

    api.getHomeInfo.mockResolvedValue({ code: 0, data: null })
    const wrapper2 = mountPage()
    await wrapper2.vm.$nextTick()
    expect(wrapper2.vm.homeInfo).toMatchObject({ view_count: 0 })
  })

  // 以前是 const { nickname, avatar } = useUserStore(), 解构后失去响应性,
  // getUserInfo() 回来得比首屏渲染晚, 问候语里的昵称一直是空的
  it('用户信息后到也能显示在问候语里', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.homeInfo.view_count).toBe(10))
    expect(wrapper.text()).not.toContain('管理员')

    const store = useUserStore()
    store.userInfo = { ...store.userInfo, nickname: '管理员' }
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('管理员')
  })

  // 仪表盘各块: 待处理数字取各列表接口的 total, 在线用户接口返回的是数组
  it('待处理数字来自各列表接口的 total', async () => {
    api.getComments.mockResolvedValue(page(3))
    api.getMessages.mockResolvedValue(page(2))
    // 回收站那次调用是 is_delete: true, 最新文章那次是 false
    api.getArticles.mockImplementation(params => Promise.resolve(
      params.is_delete ? page(4) : page(1, [{ id: 9, title: '最新一篇', status: 1, created_at: '2026-09-05T00:00:00Z' }]),
    ))
    api.getOnlineUsers.mockResolvedValue({ code: 0, data: [{ id: 1 }, { id: 2 }] })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.todo).toEqual({ comment: 3, message: 2, recycle: 4, online: 2 })
    expect(wrapper.vm.latestArticles).toHaveLength(1)
    expect(wrapper.text()).toContain('最新一篇')
  })

  // 某个接口挂掉不该让整个面板空着, 也不该抛出未捕获的 rejection
  it('单个接口失败时其他块仍然填充', async () => {
    api.getComments.mockRejectedValue(new Error('boom'))
    api.getMessages.mockResolvedValue(page(7))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.todo.comment).toBe(0)
    expect(wrapper.vm.todo.message).toBe(7)
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.vm.failedCount).toBe(1)
    expect(wrapper.text()).toContain('部分数据加载失败')
    expect(wrapper.text()).toContain('有 1 项数据没加载出来')

    // 修好之后点「刷新」提示消失
    api.getComments.mockResolvedValue(page(2))
    const retry = wrapper.findAll('button').find(b => b.text().includes('刷新'))
    await retry.trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.vm.failedCount).toBe(0)
  })

  // 分类分布按文章数倒序取前 5, 条形按最大值归一化
  it('分类分布按文章数倒序取前五', async () => {
    api.getCategorys.mockResolvedValue(page(6, [
      { id: 1, name: 'A', article_count: 2 },
      { id: 2, name: 'B', article_count: 9 },
      { id: 3, name: 'C', article_count: 5 },
      { id: 4, name: 'D', article_count: 1 },
      { id: 5, name: 'E', article_count: 7 },
      { id: 6, name: 'F', article_count: 3 },
    ]))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.categoryStat.map(c => c.name)).toEqual(['B', 'E', 'C', 'F', 'A'])
    expect(wrapper.vm.maxCategoryCount).toBe(9)
  })

  it('没有数据时各块给出空状态', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.text()).toContain('还没有文章')
    expect(wrapper.text()).toContain('还没有分类')
    expect(wrapper.text()).toContain('还没有登录记录')
  })

  it('一言接口正常时用接口返回的句子', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ json: () => Promise.resolve({ hitokoto: '接口给的一句话' }) })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.sentence).toBe('接口给的一句话'))
  })

  // 这个接口在部分网络下不通, 兜底要从内置文案里随机取, 而不是固定一句
  it('一言接口挂了从内置文案里随机取', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline'))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.sentence).not.toBe(''))

    expect(wrapper.vm.FALLBACK_SENTENCES).toContain(wrapper.vm.sentence)
  })

  it('一言接口返回空内容时也走兜底', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ json: () => Promise.resolve({}) })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.sentence).not.toBe(''))

    expect(wrapper.vm.FALLBACK_SENTENCES).toContain(wrapper.vm.sentence)
  })

  // 访问趋势: 柱子按最大值归一化, 0 的那天也要占一格
  it('访问趋势按最大值归一化并统计总数', async () => {
    api.getHomeInfo.mockResolvedValue({
      code: 0,
      data: {
        ...homeInfo,
        view_trend: [
          { date: '2026-09-05', count: 4 },
          { date: '2026-09-06', count: 0 },
          { date: '2026-09-07', count: 12 },
        ],
      },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.viewTrend).toHaveLength(3))

    expect(wrapper.vm.maxTrendCount).toBe(12)
    expect(wrapper.vm.trendTotal).toBe(16)
    expect(wrapper.text()).toContain('近 3 天共 16 次')
    // 三天都要渲染出来, 包括 0 的那天
    expect(wrapper.findAll('[title$="次"]')).toHaveLength(3)
    expect(wrapper.text()).toContain('09-06')
  })

  // 后端返回的字段缺失或全是 0 时, 不能画出一堆 NaN 高度的柱子
  it('没有访问记录时趋势图给出空状态', async () => {
    api.getHomeInfo.mockResolvedValue({
      code: 0,
      data: { ...homeInfo, view_trend: [{ date: '2026-09-07', count: 0 }] },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.viewTrend).toHaveLength(1))

    expect(wrapper.vm.maxTrendCount).toBe(1)
    expect(wrapper.text()).toContain('最近还没有访问记录')
  })

  it('接口没返回 view_trend 时不报错', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.homeInfo.view_count).toBe(10))

    expect(wrapper.vm.viewTrend).toEqual([])
    expect(wrapper.vm.trendTotal).toBe(0)
  })

  // 访客地域: 后端已排好序, 前端只负责按最大值归一化
  it('访客地域按最大值归一化', async () => {
    api.getHomeInfo.mockResolvedValue({
      code: 0,
      data: {
        ...homeInfo,
        visitor_area: [
          { area: '江苏', count: 20 },
          { area: '广东', count: 5 },
        ],
      },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.visitorArea).toHaveLength(2))

    expect(wrapper.vm.maxAreaCount).toBe(20)
    expect(wrapper.text()).toContain('江苏')
    expect(wrapper.text()).toContain('20 人')
  })

  it('没有访客记录时地域块给出空状态', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.visitorArea).toEqual([])
    expect(wrapper.vm.maxAreaCount).toBe(1)
    expect(wrapper.text()).toContain('还没有访客记录')
  })
})
