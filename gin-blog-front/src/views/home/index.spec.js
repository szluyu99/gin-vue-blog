import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import api from '@/api'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { useAppStore } from '@/store'
import { clearPosition, savePosition } from '@/utils/readingProgress'

import HomePage from './index.vue'

const { push } = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRouter: () => ({ push }),
  useRoute: () => ({ name: 'Home', path: '/' }),
}))
vi.mock('@/api', () => ({
  default: {
    getArticles: vi.fn(),
    getRandomArticle: vi.fn(),
  },
}))

// 无限滚动组件依赖 IntersectionObserver, 测试里用桩
vi.mock('v3-infinite-loading', () => ({
  default: { name: 'InfiniteLoading', template: '<div data-infinite><slot name="spinner" /></div>' },
}))

const articles = [
  { id: 1, title: '第一篇', content: '# 标题\n正文**加粗**', img: '', created_at: '2026-09-01T00:00:00Z' },
  { id: 2, title: '第二篇', content: '正文', img: '', created_at: '2026-09-02T00:00:00Z' },
]

function mountPage() {
  return mount(HomePage, {
    global: {
      stubs: {
        HomeBanner: true,
        SiteInfoCard: true,
        TalkingCarousel: true,
        ArticleCard: true,
        AppFooter: true,
        RouterLink: { template: '<a><slot /></a>' },
      },
    },
  })
}

describe('前台首页', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    clearReadHistory()
    api.getArticles.mockReset().mockResolvedValue({ code: 0, data: { page_data: articles, total: 2 } })
  })

  // 上次读到一半, 回到首页顶部直接给个继续入口
  it('上次读了一半时首页显示继续阅读', async () => {
    recordReadHistory({ id: 9, title: '继续读的文章' })
    savePosition(9, 42)
    const wrapper = mountPage()

    const card = wrapper.find('[data-resume]')
    expect(card.exists()).toBe(true)
    expect(card.text()).toContain('继续读的文章')
    expect(card.text()).toContain('读到 42%')
    // 进度条按百分比铺开
    expect(card.find('[data-resume-bar]').attributes('style')).toContain('width: 42%')
    clearPosition(9)
  })

  it('读完的文章不显示继续阅读', async () => {
    recordReadHistory({ id: 10, title: '读完的文章' })
    savePosition(10, 96)
    const wrapper = mountPage()

    expect(wrapper.find('[data-resume]').exists()).toBe(false)
    clearPosition(10)
  })

  // 刚读完最新一篇时, 继续阅读要接着指向更早那篇没读完的, 不能整块消失
  it('最新的读完了就指向更早还没读完的一篇', async () => {
    recordReadHistory({ id: 12, title: '更早没读完的' })
    savePosition(12, 30)
    // 后记录的排在最前面
    recordReadHistory({ id: 11, title: '刚读完的' })

    const wrapper = mountPage()
    const card = wrapper.find('[data-resume]')
    expect(card.exists()).toBe(true)
    expect(card.text()).toContain('更早没读完的')
    expect(card.text()).toContain('读到 30%')
    expect(card.text()).not.toContain('刚读完的')
    clearPosition(12)
  })

  // 文章回来之前封面下面是整片空白, 内容一到就整块出现; 骨架屏先把版式占住
  it('首屏加载时显示骨架屏, 数据回来后移除', async () => {
    let resolveArticles
    api.getArticles.mockReset().mockReturnValue(new Promise((resolve) => {
      resolveArticles = resolve
    }))
    const wrapper = mountPage()
    await nextTick()

    expect(wrapper.find('[data-home-skeleton]').exists()).toBe(true)

    resolveArticles({ code: 0, data: { page_data: articles, total: 2 } })
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))
    await nextTick()
    expect(wrapper.find('[data-home-skeleton]').exists()).toBe(false)
  })

  it('首屏失败后骨架屏不再显示', async () => {
    api.getArticles.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))
    expect(wrapper.find('[data-home-skeleton]').exists()).toBe(false)
  })

  it('首屏加载文章并去掉正文里的 Markdown 记号', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    // params 是 reactive 对象且会被 page_num++ 改掉, 断言调用次数而不是当时的入参快照
    expect(api.getArticles).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.articleList[0].content).not.toContain('#')
    expect(wrapper.vm.articleList[0].content).not.toContain('**')
    expect(wrapper.vm.params.page_num).toBe(2)
  })

  it('站点配置加载后写成首页的标题与分享摘要', async () => {
    const appStore = useAppStore()
    appStore.blog_config.website_name = '阵雨的博客'
    appStore.blog_config.website_intro = '往事随风而去'
    mountPage()

    await vi.waitFor(() => expect(document.title).toBe('阵雨的博客'))
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content'))
      .toBe('往事随风而去')
  })

  // 分享首页时没有 og:image, 多数平台只显示一行文字
  it('首页分享卡片带上横幅封面', async () => {
    const appStore = useAppStore()
    appStore.blog_config.website_name = '阵雨的博客'
    mountPage()

    // 封面是异步拉回来的页面数据
    appStore.page_list = [{ label: 'home', cover: 'public/uploaded/home-cover.png' }]
    await vi.waitFor(() => {
      const content = document.head.querySelector('meta[property="og:image"]')?.getAttribute('content')
      expect(content).toContain('home-cover.png')
    })
  })

  // 回归: 无限加载靠 !loading 才会继续请求, 首屏失败后 loading 停在 true
  // 就等于首页彻底不再加载文章
  it('首屏失败时 loading 复位', async () => {
    api.getArticles.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.articleList).toEqual([])
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('文章没加载出来')
  })

  // 回归: 重试时先清 loadError 会让失败提示闪没, 页面中间只剩一个空列表
  it('重试在途时保持失败提示和按钮加载态', async () => {
    api.getArticles.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getArticles.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))

    expect(wrapper.text()).toContain('文章没加载出来')
    expect(wrapper.findAll('button').find(b => b.text().includes('加载中')).attributes('disabled')).toBeDefined()

    resolveRetry({ code: 0, data: { page_data: articles, total: 2 } })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).not.toContain('文章没加载出来')
  })

  it('后端返回空数据时不抛异常', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: null })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.articleList).toEqual([])
    // 空站也不能只留下无限加载的「没有更多文章啦」
    expect(wrapper.text()).toContain('还没有发布文章')
  })

  it('无限加载: 有数据时追加并翻页', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    const state = { loaded: vi.fn(), complete: vi.fn(), error: vi.fn() }
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [{ id: 3, title: '第三篇', content: '正文' }], total: 3 } })
    await wrapper.vm.getArticlesInfinite(state)

    expect(wrapper.vm.articleList).toHaveLength(3)
    expect(wrapper.vm.params.page_num).toBe(3)
    expect(state.loaded).toHaveBeenCalled()
  })

  // 曾经的做法是首屏加载中就直接 return, 但那时一个 $state.* 都没调,
  // 组件会停在 loading 状态不再重试; 现在改成等首屏那次 promise
  it('无限加载在首屏还没回来时先等它, 不重复请求第一页', async () => {
    let resolveFirst
    api.getArticles.mockReturnValueOnce(new Promise((r) => {
      resolveFirst = () => r({ code: 0, data: { page_data: articles, total: 2 } })
    }))

    const wrapper = mountPage()
    const state = { loaded: vi.fn(), complete: vi.fn(), error: vi.fn() }
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [{ id: 3, title: '第三篇', content: '正文' }], total: 3 } })

    const pending = wrapper.vm.getArticlesInfinite(state)
    expect(state.loaded).not.toHaveBeenCalled()

    resolveFirst()
    await pending

    // 第一页 + 第二页, 各一次
    expect(api.getArticles).toHaveBeenCalledTimes(2)
    expect(wrapper.vm.articleList).toHaveLength(3)
    expect(state.loaded).toHaveBeenCalled()
  })

  // 一屏能放下 2~3 张卡片, 一页 5 条会频繁触发请求
  it('一页取 8 条', () => {
    const wrapper = mountPage()
    expect(wrapper.vm.params.page_size).toBe(8)
  })

  it('无限加载: 空数据标记完成, 失败标记错误', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    const state = { loaded: vi.fn(), complete: vi.fn(), error: vi.fn() }
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 2 } })
    await wrapper.vm.getArticlesInfinite(state)
    expect(state.complete).toHaveBeenCalled()

    api.getArticles.mockRejectedValue(new Error('boom'))
    await wrapper.vm.getArticlesInfinite(state)
    expect(state.error).toHaveBeenCalled()
  })

  // 错误插槽里的重试不限制连点: 两次同页请求会把条目翻倍
  it('连续触发无限加载时只发一次请求, 不重复追加', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    let resolveAppend
    api.getArticles.mockReset().mockImplementationOnce(() => new Promise((r) => {
      resolveAppend = r
    }))
    const first = { loaded: vi.fn(), complete: vi.fn(), error: vi.fn() }
    const second = { loaded: vi.fn(), complete: vi.fn(), error: vi.fn() }

    const p1 = wrapper.vm.getArticlesInfinite(first)
    const p2 = wrapper.vm.getArticlesInfinite(second)
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenCalledTimes(1))

    resolveAppend({ code: 0, data: { page_data: [{ id: 3, title: '第三篇', content: '正文' }], total: 3 } })
    await Promise.all([p1, p2])

    expect(wrapper.vm.articleList.map(e => e.id)).toEqual([1, 2, 3])
    expect(first.loaded).toHaveBeenCalledTimes(1)
    expect(second.loaded).not.toHaveBeenCalled()
  })

  // 即使同一页被追加两次, 也不该出现重复卡片
  it('追加时按 id 去重', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    const state = { loaded: vi.fn(), complete: vi.fn(), error: vi.fn() }
    api.getArticles.mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 2, title: '第二篇', content: '正文' }, { id: 4, title: '第四篇', content: '正文' }], total: 4 },
    })
    await wrapper.vm.getArticlesInfinite(state)

    expect(wrapper.vm.articleList.map(e => e.id)).toEqual([1, 2, 4])
  })

  it('无限加载: 返回 null 也算加载完成, 不抛异常', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    const state = { loaded: vi.fn(), complete: vi.fn(), error: vi.fn() }
    api.getArticles.mockResolvedValue({ code: 0, data: null })
    await wrapper.vm.getArticlesInfinite(state)

    expect(state.complete).toHaveBeenCalled()
    expect(state.error).not.toHaveBeenCalled()
  })

  it('底部「随便逛逛」拉到随机 id 后跳到文章页', async () => {
    api.getRandomArticle.mockResolvedValue({ data: { id: 7 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    const button = wrapper.find('[data-random-walk]')
    expect(button.exists()).toBe(true)
    await button.trigger('click')
    await flushPromises()

    expect(api.getRandomArticle).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('/article/7')
  })
})

// 加载更多时的文案和整站一致, 读屏也能听到
describe('无限加载的加载提示', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getArticles.mockReset().mockResolvedValue({ code: 0, data: { page_data: articles, total: 2 } })
  })

  it('spinner 是中文并带 role=status', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    const spinner = wrapper.find('[data-infinite] [role="status"]')
    expect(spinner.exists()).toBe(true)
    expect(spinner.text()).toBe('加载中…')
  })
})
