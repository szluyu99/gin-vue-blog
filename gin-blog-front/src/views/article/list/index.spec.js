import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { clearPosition, savePosition } from '@/utils/readingProgress'

import ArticleListPage from './index.vue'

const routeState = vi.hoisted(() => ({
  params: { categoryId: '1' },
  query: { name: '项目' },
  meta: { title: '文章列表' },
}))

const routerMock = vi.hoisted(() => ({ replace: vi.fn() }))
const caps = vi.hoisted(() => ({ scopedFeed: true }))

vi.mock('@/data', () => ({ capabilities: caps }))

vi.mock('@/api', () => ({
  default: {
    getArticles: vi.fn(),
    getCategorys: vi.fn(),
    getTags: vi.fn(),
  },
}))

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => routerMock,
}))

const articles = [
  { id: 1, title: '第一篇', content: '## 小标题\n正文**加粗**', img: 'public/uploaded/a.png', category_id: 1, category: { name: '项目' }, tags: [], created_at: '2026-09-01T00:00:00Z' },
  { id: 2, title: '没有分类的文章', content: null, img: '', category_id: 0, category: null, tags: null, created_at: '2026-09-02T00:00:00Z' },
]

function mountPage() {
  return mount(ArticleListPage, {
    global: { stubs: { BannerPage: { template: '<div><slot /></div>' }, RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('前台文章列表', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    clearReadHistory()
    routeState.params = { categoryId: '1' }
    routeState.query = { name: '项目' }
    routeState.meta = { title: '文章列表' }
    routerMock.replace.mockReset()
    caps.scopedFeed = true
    api.getArticles.mockReset().mockResolvedValue({ code: 0, data: { page_data: articles, total: 2 } })
    api.getCategorys.mockReset()
    api.getTags.mockReset()
  })

  it('渲染文章卡片, 本地封面走缩略图', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    expect(wrapper.text()).toContain('第一篇')
    // 摘要去掉 Markdown 记号后显示
    expect(wrapper.text()).toContain('小标题')
    expect(wrapper.text()).toContain('正文加粗')
    const imgs = wrapper.findAll('img')
    expect(imgs[0].attributes('src')).toBe('/api/thumb?name=a.png&w=640')
  })

  // 分类 / 标签页的卡片同样标出读过的文章, 未读的不标
  it('读过的文章标已读', async () => {
    recordReadHistory(articles[0])
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    expect(wrapper.text()).toContain('已读')
    expect(wrapper.findAll('article')[0].text()).toContain('已读')
    expect(wrapper.findAll('article')[1].text()).not.toContain('已读')
  })

  it('读到一半的文章显示进度', async () => {
    recordReadHistory(articles[0])
    savePosition(articles[0].id, 42)
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    expect(wrapper.findAll('article')[0].text()).toContain('读到 42%')
    expect(wrapper.findAll('article')[1].text()).not.toContain('读到')
    clearPosition(articles[0].id)
  })

  // 列表里直接看到阅读时长, 不用点进详情才知道
  // 分类 / 标签页可以直接订阅该范围, 不用回全站 RSS 里翻
  it('分类 / 标签页提供对应范围的 RSS 订阅', async () => {
    let wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))
    expect(wrapper.find('a[href="/rss.xml?category_id=1"]').exists()).toBe(true)
    // 无障碍名称也用真实分类名, 读屏不会读成「订阅文章列表的 RSS」
    expect(wrapper.find('a[aria-label="订阅项目的 RSS"]').exists()).toBe(true)

    routeState.params = { tagId: '7' }
    routeState.query = { name: 'Go' }
    wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))
    expect(wrapper.find('a[href="/rss.xml?tag_id=7"]').exists()).toBe(true)
  })

  // 演示站 / 静态站没有后端生成的 RSS, 入口点过去是 404, 自动发现也不该指向它
  it('没有 RSS 能力时不显示订阅入口', async () => {
    caps.scopedFeed = false
    document.head.innerHTML = ''
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))
    expect(wrapper.find('a[href^="/rss.xml"]').exists()).toBe(false)
    wrapper.unmount()
    expect(document.head.querySelector('link[type="application/rss+xml"]')).toBeNull()
  })

  // 订阅自动发现: 浏览器扩展 / 阅读器按当前页面的订阅声明发现 RSS
  it('把当前分类 / 标签的订阅写进自动发现声明', async () => {
    document.head.innerHTML = '<link rel="alternate" type="application/rss+xml" href="/rss.xml">'
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    const link = () => document.head.querySelector('link[rel="alternate"][type="application/rss+xml"]')
    expect(link()?.getAttribute('href')).toBe('/rss.xml?category_id=1')
    // 标题用分类 / 标签的真实名字, 不是通用的「文章列表订阅」
    expect(link()?.getAttribute('title')).toBe('项目订阅')

    wrapper.unmount()
    expect(link()?.getAttribute('href')).toBe('/rss.xml')
  })

  // 直接打开 /categories/1 (地址不带 ?name=) 时, 名字要等接口回来才知道
  it('分类名回来之前用通用标题, 回来之后换成真实名字', async () => {
    routeState.query = {}
    api.getCategorys.mockResolvedValue({ code: 0, data: [{ id: 1, name: '后端' }] })
    document.head.innerHTML = '<link rel="alternate" type="application/rss+xml" href="/rss.xml">'
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    const link = () => document.head.querySelector('link[rel="alternate"][type="application/rss+xml"]')
    await vi.waitFor(() => expect(link()?.getAttribute('title')).toBe('后端订阅'))
    expect(link()?.getAttribute('href')).toBe('/rss.xml?category_id=1')
  })

  it('显示阅读时长', async () => {
    api.getArticles.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...articles[0], content: `<p>${'字'.repeat(800)}</p>` }], total: 1 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(1))

    expect(wrapper.text()).toContain('约 2 分钟')
  })

  // 列表接口的 content 只有摘要, 后端会按完整正文算好 reading_minutes
  it('优先使用后端算好的阅读时长', async () => {
    api.getArticles.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...articles[0], content: '只有摘要', reading_minutes: 7 }], total: 1 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(1))

    expect(wrapper.text()).toContain('约 7 分钟')
  })

  // 列表里的专栏入口: 点进去看整个系列, 不用先进详情页
  it('专栏文章显示专栏入口', async () => {
    api.getArticles.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...articles[0], series: 'Go 进阶' }], total: 1 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(1))

    expect(wrapper.find('a[href="/series?name=Go%20%E8%BF%9B%E9%98%B6"]').exists()).toBe(true)
  })

  // 列表行原来直接铺在页面背景上、只有分隔线, 配上次级色文字看起来像半透明的
  // 未加载区域; 现在和首页一样放在主题卡片底上
  it('文章行是主题卡片, 不再用分隔线', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    const rows = wrapper.findAll('article')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.classes()).toEqual(expect.arrayContaining(['theme-card', 'theme-card-hover']))
    }
    expect(wrapper.find('.divide-y').exists()).toBe(false)
  })

  // 后端 category 是指针, 未分类的文章返回 null
  it('分类为 null 的文章不会让页面崩掉', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    expect(wrapper.text()).toContain('没有分类的文章')
    // 未分类文章不能再渲染 /categories/undefined 这种空链接
    const hrefs = wrapper.findAll('a').map(a => a.attributes('href') ?? '')
    expect(hrefs.some(href => href.includes('undefined'))).toBe(false)
  })

  // 分类被删掉 / 编号写错时, 原来只显示「这里还没有文章」和半截标题「分类 - 」
  it('分类 id 不存在时给出明确提示和出口', async () => {
    routeState.params = { categoryId: '999' }
    routeState.query = {}
    routeState.meta = { title: '分类' }
    api.getCategorys.mockResolvedValue({ code: 0, data: [{ id: 1, name: '项目' }] })
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.notFound).toBe(true))

    expect(wrapper.text()).toContain('这个分类不存在')
    expect(wrapper.text()).not.toContain('这里还没有文章')
    const hrefs = wrapper.findAll('a').map(a => a.attributes('href'))
    expect(hrefs).toContain('/categories')
  })

  it('标签 id 不存在时退回标签列表', async () => {
    routeState.params = { tagId: '999' }
    routeState.query = {}
    routeState.meta = { title: '标签' }
    api.getTags.mockResolvedValue({ code: 0, data: [{ id: 1, name: 'Vue' }] })
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.notFound).toBe(true))

    expect(wrapper.text()).toContain('这个标签不存在')
    expect(wrapper.findAll('a').map(a => a.attributes('href'))).toContain('/tags')
  })

  // 回归: 以前 loading 只在成功路径上复位, 接口失败页面永远停在加载态
  it('接口失败时 loading 复位, 列表保持空数组', async () => {
    api.getArticles.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.articleList).toEqual([])
  })

  it('后端返回空数据时列表不会变成 null', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: null })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.articleList).toEqual([])
    expect(wrapper.vm.total).toBe(0)
  })

  // 以前接口把 total 丢掉, 前台只取第一页, 分类下超过一页的文章没有入口能看到
  it('按分页参数请求, 并按总数算出页数', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: articles, total: 25 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(25))

    expect(api.getArticles).toHaveBeenCalledWith(expect.objectContaining({ page_num: 1, page_size: 9 }))
    expect(wrapper.vm.pageCount).toBe(3)
  })

  it('切页会带上新的页码重新请求', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: articles, total: 25 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(25))
    window.scrollTo = vi.fn()

    wrapper.vm.current = 2
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenCalledWith(expect.objectContaining({ page_num: 2 })))
    expect(window.scrollTo).toHaveBeenCalled()
  })

  // 页码写进地址栏: 刷新 / 分享 / 从详情页后退都要回到原来那一页
  it('地址栏带 page 时直接从那一页开始', async () => {
    routeState.query = { name: '项目', page: '2' }
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: articles, total: 25 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenCalledWith(expect.objectContaining({ page_num: 2 })))

    expect(wrapper.vm.current).toBe(2)
  })

  // 手改地址 / 文章被删后 ?page=99 会取到空列表, 不能停在一个空页上
  it('地址里的页码超过总页数时回到最后一页', async () => {
    routeState.query = { name: '项目', page: '99' }
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 25 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.current).toBe(3))

    expect(api.getArticles).toHaveBeenCalledWith(expect.objectContaining({ page_num: 3 }))
  })

  it('翻页时把页码写回地址, 保留分类名', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: articles, total: 25 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(25))

    wrapper.vm.current = 2
    await vi.waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith({ query: { name: '项目', page: '2' } }))
  })

  // 之前这里写的是 <NPagination>, 但前台没装 naive-ui, 组件解析不到,
  // 分页器一个像素都渲染不出来。上面那条用例直接改 vm.current, 所以没抓到
  it('多于一页时真的把分页器渲染出来', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: articles, total: 25 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(25))
    await wrapper.vm.$nextTick()

    const pager = wrapper.find('nav[aria-label="分页"]')
    expect(pager.exists()).toBe(true)
    expect(pager.find('[aria-current="page"]').text()).toBe('1')

    // 点分页器上的「2」要真的翻页, 而不是只有 vm.current 能改
    await pager.findAll('button').find(b => b.text() === '2').trigger('click')
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenCalledWith(expect.objectContaining({ page_num: 2 })))
  })

  it('卡片错峰入场, 翻页后不再错峰', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: articles, total: 25 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(25))
    await wrapper.vm.$nextTick()

    const delays = () => wrapper.findAll('.card-enter').map(c => c.attributes('style'))
    expect(delays()).toEqual(['--i: 0;', '--i: 1;'])

    wrapper.vm.current = 2
    await vi.waitFor(() => expect(wrapper.vm.staggered).toBe(false))
    await wrapper.vm.$nextTick()

    expect(delays()).toEqual(['--i: 0;', '--i: 0;'])
  })

  it('只有一页时不渲染分页器', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(2))

    expect(wrapper.vm.pageCount).toBe(1)
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('这里还没有文章')
  })

  it('没有文章时给出空列表提示', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('这里还没有文章')
  })

  // 翻页失败时不能停在上一页的内容上, 也不能还留着可点的分页
  it('翻页失败时显示失败提示, 隐藏上一页内容和分页', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: articles, total: 30 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageCount).toBe(4))
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(true)

    api.getArticles.mockRejectedValue(new Error('boom'))
    wrapper.vm.current = 2
    await wrapper.vm.getArticles()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('第一篇')
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(false)
  })

  // 回归: 接口失败原来也显示「这里还没有文章」
  it('接口失败显示加载失败而不是空列表, 重试后恢复', async () => {
    api.getArticles.mockReset().mockRejectedValue(new Error('boom'))
    api.getCategorys.mockResolvedValue({ code: 0, data: [] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('这里还没有文章')

    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: articles, total: 2 } })
    await wrapper.get('[role="alert"] button').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))
    expect(wrapper.vm.loadError).toBe(false)
  })

  // 重试时先清 loadError 会让上一页内容顶着新页码重新出现, 也没有加载提示
  it('重试过程中保持失败提示, 不把上一页内容当成新页', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: articles, total: 30 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageCount).toBe(4))

    api.getArticles.mockRejectedValueOnce(new Error('boom'))
    wrapper.vm.current = 2
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getArticles.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.get('[role="alert"] button').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('第一篇')
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(false)

    resolveRetry({
      code: 0,
      data: { page_data: [{ ...articles[0], id: 9, title: '第二页文章' }], total: 30 },
    })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).toContain('第二页文章')
    expect(wrapper.text()).not.toContain('第一篇')
  })

  // 分享出去的 /categories/1 不带 ?name=, 以前标题会变成「分类 - undefined」
  it('分类地址没带 name 时按 id 补齐名称和页面标题', async () => {
    routeState.query = {}
    api.getCategorys.mockResolvedValue({ code: 0, data: [{ id: 1, name: '项目' }, { id: 2, name: '生活' }] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.name).toBe('项目'))

    expect(api.getCategorys).toHaveBeenCalled()
    expect(document.title).toContain('项目')
    expect(document.title).not.toContain('undefined')
  })

  it('标签地址没带 name 时走标签接口补齐', async () => {
    routeState.params = { tagId: '2' }
    routeState.query = {}
    api.getTags.mockResolvedValue({ code: 0, data: [{ id: 2, name: 'Go' }] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.name).toBe('Go'))

    expect(api.getTags).toHaveBeenCalled()
    expect(api.getCategorys).not.toHaveBeenCalled()
    expect(document.title).toContain('Go')
  })

  // 分享链接可能带着改名前的旧名字: 地址栏里的 name 只用于首屏, 以库里的名字为准
  it('地址里的 name 和接口不一致时显示接口里的名字', async () => {
    routeState.query = { name: '改名前的分类' }
    api.getCategorys.mockResolvedValue({ code: 0, data: [{ id: 1, name: '项目' }] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.name).toBe('项目'))

    expect(wrapper.vm.notFound).toBe(false)
    expect(document.title).toContain('项目')
    expect(document.title).not.toContain('改名前')
  })

  // 分类被删除后旧链接还可能带着 ?name=, 以前会显示「这里还没有文章」而看不出分类已不在
  it('带 name 但分类已不存在时仍然给出不存在提示', async () => {
    routeState.params = { categoryId: '999' }
    routeState.query = { name: '已经删掉的分类' }
    routeState.meta = { title: '分类' }
    api.getCategorys.mockResolvedValue({ code: 0, data: [{ id: 1, name: '项目' }] })
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.notFound).toBe(true))

    expect(wrapper.text()).toContain('这个分类不存在')
    expect(wrapper.text()).not.toContain('这里还没有文章')
  })

  it('快速翻页时慢回来的旧页不会盖掉新页', async () => {
    window.scrollTo = vi.fn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.articleList).toHaveLength(2))

    let resolveOld
    api.getArticles
      .mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
      .mockResolvedValueOnce({ code: 0, data: { page_data: [{ ...articles[0], id: 3, title: '第三页' }], total: 30 } })

    wrapper.vm.current = 2
    await wrapper.vm.$nextTick()
    wrapper.vm.current = 3
    await vi.waitFor(() => expect(wrapper.vm.articleList[0]?.id).toBe(3))

    resolveOld({ code: 0, data: { page_data: [{ ...articles[0], id: 2, title: '第二页' }], total: 30 } })
    await new Promise(r => setTimeout(r))
    expect(wrapper.vm.articleList[0].id).toBe(3)
    expect(wrapper.vm.loading).toBe(false)
  })
})
