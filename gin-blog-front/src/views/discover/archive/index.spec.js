import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { clearPosition, savePosition } from '@/utils/readingProgress'

import ArchivePage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getArchives: vi.fn(),
    getArchiveYears: vi.fn(),
  },
}))

const routeState = vi.hoisted(() => ({ query: {} }))
const routerMock = vi.hoisted(() => ({ replace: vi.fn() }))

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => routerMock,
}))

const page1 = {
  page_data: [
    { id: 1, title: '第一篇', created_at: '2026-09-01T00:00:00Z' },
    { id: 2, title: '第二篇', created_at: '2026-08-01T00:00:00Z' },
  ],
  total: 60,
}

function mountPage() {
  return mount(ArchivePage, {
    global: {
      stubs: {
        BannerPage: { template: '<div><slot /></div>' },
        // 桩把 to 渲染成 href, 才能断言标题用的是 RouterLink 而不是 <a @click>
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  })
}

describe('归档', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    clearReadHistory()
    routeState.query = {}
    routerMock.replace.mockReset()
    api.getArchives.mockReset().mockResolvedValue({ code: 0, data: { ...page1 } })
    api.getArchiveYears.mockReset().mockResolvedValue({ code: 0, data: [] })
    Element.prototype.scrollIntoView = vi.fn()
  })

  // 翻旧文章时也标出读过的, 不用点进去才想起来
  it('归档里标出读过的文章', async () => {
    recordReadHistory({ id: 1, title: '第一篇' })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))

    const links = wrapper.findAll('a[href^="/article/"]')
    expect(links[0].text()).toContain('已读')
    expect(links[1].text()).not.toContain('已读')
  })

  // 读到一半的归档条目显示进度, 和首页 / 文章列表一致
  it('读到一半的归档显示进度', async () => {
    recordReadHistory({ id: 1, title: '第一篇' })
    savePosition(1, 42)
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))

    expect(wrapper.findAll('a[href^="/article/"]')[0].text()).toContain('读到 42%')
    clearPosition(1)
  })

  // 月份可以收起, 归档长的时候不用一路滚
  it('可以收起某个月份', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))

    const toggle = wrapper.find('[data-month-toggle]')
    const key = wrapper.vm.monthGroups[0].key
    const list = wrapper.find(`#month-${key}`)
    expect(list.attributes('style') ?? '').not.toContain('display: none')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find(`#month-${key}`).attributes('style')).toContain('display: none')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
  })

  // 收起某个月后点年份跳转, 目标月份要自动展开, 不能滚过去只看到折叠标题
  it('跳年会展开目标年份的月份', async () => {
    api.getArchiveYears.mockResolvedValue({
      code: 0,
      data: [
        { year: '2026', count: 2, page_num: 1 },
        { year: '2025', count: 5, page_num: 2 },
      ],
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))
    await vi.waitFor(() => expect(wrapper.findAll('[data-year-jump]')).toHaveLength(2))

    const toggle = wrapper.find('[data-month-toggle="2026-09"]')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await wrapper.findAll('[data-year-jump]')[0].trigger('click')

    expect(wrapper.find('[data-month-toggle="2026-09"]').attributes('aria-expanded')).toBe('true')
  })

  // 归档一页 50 条, 老文章要翻很多页; 年份入口直接落到该年第一篇所在的页
  it('年份入口列出全部年份, 点击跳到该年所在页', async () => {
    api.getArchiveYears.mockResolvedValue({
      code: 0,
      data: [
        { year: '2026', count: 40, page_num: 1 },
        { year: '2025', count: 20, page_num: 2 },
      ],
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.years).toHaveLength(2))

    expect(api.getArchiveYears).toHaveBeenCalledWith({ page_size: 50 })
    const chips = wrapper.findAll('[data-year-jump]')
    expect(chips.map(c => c.text().replace(/\s+/g, ''))).toEqual(['2026年40', '2025年20'])

    await chips[1].trigger('click')
    await vi.waitFor(() => expect(api.getArchives).toHaveBeenLastCalledWith({ page_num: 2, page_size: 50 }))
  })

  // 年份所在页往往以上一年的尾巴开头, 跳页后要滚到该年第一组, 不能停在页首;
  // 跳页时也不该先滚回页首, 否则会从顶部再滑下来
  it('跨页跳年滚到该年第一篇文章, 而不是页首', async () => {
    api.getArchiveYears.mockResolvedValue({
      code: 0,
      data: [
        { year: '2026', count: 40, page_num: 1 },
        { year: '2025', count: 20, page_num: 2 },
      ],
    })
    api.getArchives
      .mockResolvedValueOnce({ code: 0, data: { ...page1 } })
      .mockResolvedValue({
        code: 0,
        data: {
          page_data: [
            { id: 3, title: '2026 尾巴', created_at: '2026-01-05T00:00:00Z' },
            { id: 4, title: '2025 开头', created_at: '2025-12-30T00:00:00Z' },
          ],
          total: 60,
        },
      })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.years).toHaveLength(2))

    const scrollIntoView = Element.prototype.scrollIntoView
    scrollIntoView.mockClear()
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo
    const chips = wrapper.findAll('[data-year-jump]')
    await chips[1].trigger('click')

    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))
    await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' }))
    expect(wrapper.vm.activeYear).toBe('2025')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  // 小站一年的文章不满一页: 两年都在第 1 页, 点 2025 不能回到页首
  it('同页跳年滚到那一年, 高亮跟着变', async () => {
    api.getArchiveYears.mockResolvedValue({
      code: 0,
      data: [
        { year: '2026', count: 1, page_num: 1 },
        { year: '2025', count: 1, page_num: 1 },
      ],
    })
    api.getArchives.mockResolvedValue({
      code: 0,
      data: {
        page_data: [
          { id: 1, title: '2026 的文章', created_at: '2026-09-01T00:00:00Z' },
          { id: 2, title: '2025 的文章', created_at: '2025-12-30T00:00:00Z' },
        ],
        total: 2,
      },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))
    await vi.waitFor(() => expect(wrapper.vm.years).toHaveLength(2))

    const scrollIntoView = Element.prototype.scrollIntoView
    scrollIntoView.mockClear()
    const chips = wrapper.findAll('[data-year-jump]')
    await chips[1].trigger('click')

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
    expect(wrapper.vm.activeYear).toBe('2025')
  })

  // 年份只是辅助入口, 接口挂了不能影响归档本身
  it('年份接口失败不影响归档列表', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    api.getArchiveYears.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))

    expect(wrapper.vm.years).toEqual([])
    expect(wrapper.text()).toContain('第一篇')
    consoleError.mockRestore()
  })

  it('挂载后按第一页拉取并渲染', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))

    expect(api.getArchives).toHaveBeenCalledWith({ page_num: 1, page_size: 50 })
    expect(wrapper.vm.total).toBe(60)
    expect(wrapper.text()).toContain('第一篇')
    // 计数文案要用 total: 以前用的是当页条数(page_size=50), 分页后会少报
    expect(wrapper.text()).toContain('目前共计 60 篇文章')
  })

  it('地址栏带 page 时直接从那一页开始', async () => {
    routeState.query = { page: '2' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArchives).toHaveBeenCalledWith({ page_num: 2, page_size: 50 }))

    expect(wrapper.vm.current).toBe(2)
  })

  it('翻页时把页码写回地址', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))

    wrapper.vm.current = 2
    await vi.waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith({ query: { page: '2' } }))
  })

  // 系统开启「减少动态效果」时, JS 的翻页也要直接跳而不是平滑滚动
  it('减少动态效果时翻页直接回到顶部', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))

    const matchMedia = vi.fn().mockReturnValue({ matches: true })
    vi.stubGlobal('matchMedia', matchMedia)
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo
    try {
      wrapper.vm.current = 2
      await vi.waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ behavior: 'auto', top: 0 }))
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('切换页数会重新拉取', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))
    window.scrollTo = vi.fn()

    wrapper.vm.current = 2
    await vi.waitFor(() => expect(api.getArchives).toHaveBeenCalledWith({ page_num: 2, page_size: 50 }))
    expect(window.scrollTo).toHaveBeenCalled()
  })

  // 归档的意义就是时间轴, 之前是平铺一长串, 看不出年月节奏
  it('按年月分组, 同月的归到一组', async () => {
    api.getArchives.mockResolvedValue({ code: 0, data: {
      page_data: [
        { id: 1, title: '九月甲', created_at: '2026-09-05T00:00:00Z' },
        { id: 2, title: '九月乙', created_at: '2026-09-01T00:00:00Z' },
        { id: 3, title: '八月甲', created_at: '2026-08-20T00:00:00Z' },
        { id: 4, title: '去年', created_at: '2025-08-20T00:00:00Z' },
      ],
      total: 4,
    } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(4))

    // 接口已按时间倒序返回, 分组保持这个顺序
    expect(wrapper.vm.monthGroups.map(g => g.key)).toEqual(['2026-09', '2026-08', '2025-08'])
    expect(wrapper.vm.monthGroups[0].items).toHaveLength(2)
    expect(wrapper.text()).toContain('2026 年 9 月')
    // 同名月份跨年不能合并
    expect(wrapper.text()).toContain('2025 年 8 月')
  })

  // 一个月份跨页时, 两页都会出现同名分组; 计数也只是当页的条数,
  // 不能写成「10 篇」让人以为那个月只有 10 篇
  it('同一月份跨页时标出续篇, 条数注明只是本页', async () => {
    const sept = Array.from({ length: 50 }, (_, i) => ({
      id: i + 1,
      title: `九月${i + 1}`,
      created_at: '2026-09-10T00:00:00Z',
    }))
    api.getArchives.mockImplementation(({ page_num }) => Promise.resolve({
      code: 0,
      data: page_num === 1
        ? { page_data: sept, total: 60, first_month_continued: false, last_month_continued: true }
        : {
            page_data: [
              { id: 51, title: '九月五十一', created_at: '2026-09-09T00:00:00Z' },
              { id: 52, title: '九月五十二', created_at: '2026-09-08T00:00:00Z' },
              { id: 53, title: '八月一', created_at: '2026-08-01T00:00:00Z' },
            ],
            total: 60,
            first_month_continued: true,
            last_month_continued: false,
          },
    }))
    const wrapper = mountPage()
    // 第 1 页只是九月的开头, 后面还有一页
    await vi.waitFor(() => expect(wrapper.vm.monthGroups[0]?.partial).toBe(true))
    expect(wrapper.text()).toContain('本页 50 篇')

    window.scrollTo = vi.fn()
    wrapper.vm.current = 2
    await vi.waitFor(() => expect(wrapper.vm.monthGroups[0]?.continued).toBe(true))

    expect(wrapper.text()).toContain('2026 年 9 月（续）')
    expect(wrapper.text()).toContain('本页 2 篇')
    // 八月在最后一页里是完整的一组, 计数就是整月总数
    expect(wrapper.vm.monthGroups[1].partial).toBe(false)
    expect(wrapper.text()).toContain('1 篇')
  })

  // 直接打开第 2 页(书签 / 分享 / 从详情页后退)时前端没有上一页可参考,
  // 跨页标记只能由后端返回; 以前按「顺序翻页才记上一页」在这条路径上标不出「续」
  it('直接打开第 2 页也能标出续篇', async () => {
    routeState.query = { page: '2' }
    api.getArchives.mockResolvedValue({ code: 0, data: {
      page_data: [
        { id: 51, title: '九月五十一', created_at: '2026-09-09T00:00:00Z' },
        { id: 52, title: '八月一', created_at: '2026-08-01T00:00:00Z' },
      ],
      total: 60,
      first_month_continued: true,
      last_month_continued: false,
    } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.monthGroups[0]?.continued).toBe(true))

    expect(wrapper.text()).toContain('2026 年 9 月（续）')
    expect(wrapper.text()).toContain('本页 1 篇')
  })

  // 标题以前是 <a @click="router.push()">, 没有 href, 中键新开/复制链接都用不了
  it('标题走 RouterLink, 带上 to', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.archiveList).toHaveLength(2))

    const links = wrapper.findAll('a')
    expect(links.length).toBeGreaterThan(0)
    expect(links[0].attributes('href')).toBe('/article/1')
  })

  // 以前分页整段被注释掉, page_size 写死 50, 第 51 篇之后没有入口
  it('总数超过一页时渲染分页器', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(60))
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.pageCount).toBe(2)
    const pager = wrapper.find('nav[aria-label="分页"]')
    expect(pager.exists()).toBe(true)

    window.scrollTo = vi.fn()
    await pager.findAll('button').find(b => b.text() === '2').trigger('click')
    await vi.waitFor(() => expect(api.getArchives).toHaveBeenCalledWith({ page_num: 2, page_size: 50 }))
  })

  it('翻页失败时显示失败提示, 隐藏上一页内容和分页', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageCount).toBe(2))
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(true)

    api.getArchives.mockRejectedValue(new Error('boom'))
    wrapper.vm.current = 2
    await wrapper.vm.getArchives()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('第一篇')
    expect(wrapper.text()).not.toContain('目前共计')
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(false)
  })

  // 回归: 以前 loading 只在成功路径复位, 失败就一直停在加载态
  it('接口失败时 loading 复位并给出重试入口', async () => {
    api.getArchives.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.archiveList).toEqual([])
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('还没有文章')
  })

  // 回归: 以前直接取 resp.data.page_data, data 为空会抛在 onMounted 里
  it('后端返回空数据时不抛异常', async () => {
    api.getArchives.mockResolvedValue({ code: 0, data: null })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.archiveList).toEqual([])
    expect(wrapper.vm.total).toBe(0)
    expect(wrapper.vm.monthGroups).toEqual([])
    expect(wrapper.text()).toContain('还没有文章')
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(false)
  })

  // 重试时先清 loadError 会让「目前共计 0 篇」「还没有文章」闪出来,
  // 旧一页内容也会顶着新页码重新出现; 重试期间应保持失败提示和按钮加载态
  it('点重新加载的过程中保持失败提示, 不闪空状态和旧内容', async () => {
    let resolveRetry
    api.getArchives
      .mockRejectedValueOnce(new Error('boom'))
      .mockImplementationOnce(() => new Promise((r) => {
        resolveRetry = r
      }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('还没有文章')
    expect(wrapper.text()).not.toContain('目前共计')
    expect(wrapper.findAll('button').find(b => b.text().includes('加载中')).attributes('disabled')).toBeDefined()

    resolveRetry({ code: 0, data: { ...page1 } })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).toContain('第一篇')
  })
})
