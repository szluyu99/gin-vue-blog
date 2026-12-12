import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import api from '@/api'
import { clearReadHistory } from '@/composables/useReadHistory'
import { useUserStore } from '@/store'
import { typesetMath } from '@/utils/mathjax'

import ArticleDetail from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getArticleDetail: vi.fn(),
    getComments: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    getHotArticles: vi.fn().mockResolvedValue({ code: 0, data: [] }),
  },
}))

const routerMock = vi.hoisted(() => ({ replace: vi.fn() }))
const routeState = vi.hoisted(() => ({ params: { id: '1' } }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => routerMock,
}))

// MathJax 只在正文含公式时加载, 测试里不需要真的去加载
vi.mock('@/utils/mathjax', () => ({
  typesetMath: vi.fn().mockResolvedValue(undefined),
  hasMath: () => false,
}))

const article = {
  id: 1,
  title: '第一篇',
  content: '# 标题\n\n```go\nfmt.Println("hi")\n```',
  img: 'public/uploaded/a.png',
  like_count: 3,
  view_count: 10,
  comment_count: 0,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
  tags: [{ id: 1, name: 'Go' }],
  category: { id: 1, name: '项目' },
  newest_articles: [],
  recommend_articles: [],
  last_article: {},
  next_article: {},
}

function mountPage() {
  return mount(ArticleDetail, {
    global: {
      stubs: {
        BannerInfo: true,
        Catalogue: true,
        Copyright: true,
        Forward: true,
        LastNext: true,
        LatestList: true,
        Recommend: true,
        Reward: true,
        Comment: true,
        AppFooter: true,
        RouterLink: { template: '<a><slot /></a>' },
      },
    },
  })
}

describe('文章详情', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getArticleDetail.mockReset().mockResolvedValue({ code: 0, data: { ...article } })
  })

  // 结构化数据写在全局 document 上, 上一个用例的晚到响应不能留给下一个用例
  afterEach(() => {
    document.getElementById('gvb-structured-data')?.remove()
    // 专注阅读会改 <html> 的 class 并写 localStorage, 用例之间要清掉
    document.documentElement.classList.remove('reading-mode')
    localStorage.removeItem('gvb_reading_mode')
    delete document.documentElement.dataset.fontSize
  })

  // 横幅是封面叠白字, 打印时背景图不输出: 用只读屏 / 纸面可见的抬头补标题与日期
  it('打印抬头带标题与日期, 屏幕上隐藏', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalled())
    await flushPromises()

    const heading = wrapper.find('.print-only')
    expect(heading.exists()).toBe(true)
    expect(heading.text()).toContain('第一篇')
    expect(heading.text()).toContain('2026-09-01')
    expect(heading.find('h1').exists()).toBe(true)
  })

  // 打开文章就记一条最近阅读, 只存 id / 标题 / 封面
  it('打开文章后写入本地最近阅读', async () => {
    clearReadHistory()
    mountPage()
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalled())
    await flushPromises()

    const stored = JSON.parse(localStorage.getItem('blog-read-history'))
    expect(stored[0]).toMatchObject({ id: 1, title: '第一篇', cover: article.img })
  })

  // 没填摘要的文章, 分享卡片不能只剩一行标题
  it('没填摘要时用正文开头做分享描述', async () => {
    mountPage()
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalled())
    await flushPromises()

    // 正文 '# 标题' + 一段代码块, 去掉 Markdown 记号后只剩「标题」
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('标题')
    expect(document.head.querySelector('meta[property="og:description"]')?.getAttribute('content')).toBe('标题')
    // JSON-LD 是 [文章, 面包屑] 数组, 取第一项
    expect(JSON.parse(document.getElementById('gvb-structured-data').textContent)[0].description).toBe('标题')
  })

  // 分享卡片里能看出文章属于哪个分类、打了什么标签
  it('文章分类与标签写进分享元信息', async () => {
    mountPage()
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalled())
    await flushPromises()

    expect(document.head.querySelector('meta[property="article:section"]')?.getAttribute('content')).toBe('项目')
    expect([...document.head.querySelectorAll('meta[property="article:tag"]')].map(el => el.getAttribute('content'))).toEqual(['Go'])
  })

  it('markdown 正文被解析成 HTML', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.data.content).toContain('<h1')
    expect(wrapper.vm.data.content).toContain('<code')
  })

  // 发完评论 / 评论区首次加载完成后, 页头的评论数要跟着更新,
  // 不能停在进页面时文章接口返回的快照
  it('评论区回传总数时页头评论数同步更新', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    const comment = wrapper.findComponent({ name: 'Comment' })
    expect(comment.exists()).toBe(true)
    comment.vm.$emit('count-change', 5)
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.data.comment_count).toBe(5)
  })

  // 侧边栏在窄屏隐藏, 需要一个能打开目录的入口
  it('窄屏目录按钮打开抽屉', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    const button = wrapper.find('button[aria-controls="article-toc"]')
    expect(button.exists()).toBe(true)
    expect(wrapper.vm.tocOpen).toBe(false)

    await button.trigger('click')
    expect(wrapper.vm.tocOpen).toBe(true)
  })

  // 正文回来前卡片是空的, 数据一到点赞 / 收藏 / 上下篇一起长出来, 页面会跳
  it('正文加载时显示骨架, 数据回来后移除', async () => {
    let resolveArticle
    api.getArticleDetail.mockReset().mockReturnValue(new Promise((resolve) => {
      resolveArticle = resolve
    }))
    const wrapper = mountPage()
    await nextTick()

    expect(wrapper.find('[data-article-skeleton]').exists()).toBe(true)

    resolveArticle({ code: 0, data: article })
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    await nextTick()
    expect(wrapper.find('[data-article-skeleton]').exists()).toBe(false)
  })

  it('封面用 img 高优先级加载, 没有封面时只留主题色渐变', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    // 封面必须是可标高优先级的 <img>, 不再是等样式计算的低优先级背景图
    expect(wrapper.find('.banner-scene').exists()).toBe(true)
    const cover = wrapper.find('.banner-scene img.banner-cover-img')
    expect(cover.exists()).toBe(true)
    expect(cover.attributes('src')).toContain('/public/uploaded/a.png')
    expect(cover.attributes('fetchpriority')).toBe('high')
    expect(wrapper.vm.styleVal['--banner-fallback']).toContain('linear-gradient')
    expect(wrapper.vm.styleVal['--banner-fallback']).toContain('--c-primary')

    api.getArticleDetail.mockResolvedValue({ code: 0, data: { ...article, img: '' } })
    const wrapper2 = mountPage()
    await vi.waitFor(() => expect(wrapper2.vm.loading).toBe(false))
    expect(wrapper2.find('.banner-scene img.banner-cover-img').exists()).toBe(false)
    expect(wrapper2.vm.styleVal['--banner-fallback']).toContain('linear-gradient')
    expect(wrapper2.vm.styleVal['--banner-fallback']).toContain('--c-primary')
  })

  // 专注阅读: 收起侧栏与装饰, 正文限宽居中, 偏好下次打开文章仍然生效
  it('专注阅读开关收起侧栏并记住偏好', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.find('.article-sidebar').exists()).toBe(true)
    expect(document.documentElement.classList.contains('reading-mode')).toBe(false)
    // 普通模式下目录入口只在窄屏出现
    expect(wrapper.find('.article-toc-trigger').classes()).toContain('lg:hidden')

    await wrapper.findAll('button').find(b => b.text().includes('专注阅读')).trigger('click')

    expect(wrapper.vm.readingMode).toBe(true)
    expect(document.documentElement.classList.contains('reading-mode')).toBe(true)
    expect(localStorage.getItem('gvb_reading_mode')).toBe('1')
    // 侧栏里的目录和热门文章整列收起 (手机抽屉里的目录不受影响)
    expect(wrapper.find('.article-sidebar').exists()).toBe(false)
    // 专注阅读时宽屏也保留目录入口, 长文仍能跳转
    expect(wrapper.find('.article-toc-trigger').classes()).not.toContain('lg:hidden')
    expect(wrapper.text()).toContain('退出专注')
    expect(wrapper.find('.card-view').classes()).toContain('lg:max-w-[860px]')
    // 工具条收起了, 字号仍能在右上角调整
    const fontBtn = wrapper.findAll('button').find(b => b.text().includes('字号'))
    expect(fontBtn.text()).toContain('中')
    await fontBtn.trigger('click')
    expect(document.documentElement.dataset.fontSize).toBe('l')

    wrapper.unmount()
    expect(document.documentElement.classList.contains('reading-mode')).toBe(false)
  })

  it('上次开启过专注阅读, 再打开文章时直接进入', async () => {
    localStorage.setItem('gvb_reading_mode', '1')
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.readingMode).toBe(true)
    expect(document.documentElement.classList.contains('reading-mode')).toBe(true)
  })

  // 回归: 以前在 try 里 await typesetMath, loading 要等 MathJax(约 1MB, 走 CDN)
  // 加载并排版完才复位, 公式页在慢网络下正文空白好几秒
  it('公式渲染还没完成时首屏已经可以显示', async () => {
    let resolveMath
    typesetMath.mockImplementationOnce(() => new Promise((resolve) => {
      resolveMath = resolve
    }))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.vm.data.title).toBe('第一篇')
    expect(wrapper.html()).toContain('fmt.Println')

    resolveMath?.()
    await flushPromises()
  })

  // 后端这些字段可能是 null: 未分类、没有上一篇、没有推荐文章
  it('可空字段为 null 时退化成默认值, 页面不崩', async () => {
    api.getArticleDetail.mockResolvedValue({
      code: 0,
      data: {
        ...article,
        content: null,
        tags: null,
        category: null,
        last_article: null,
        next_article: null,
        newest_articles: null,
        recommend_articles: null,
      },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.data.tags).toEqual([])
    expect(wrapper.vm.data.recommend_articles).toEqual([])
    expect(wrapper.vm.data.category).toEqual({})
    expect(wrapper.vm.data.content).toBe('')
  })

  it('给代码块加上复制按钮', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
      writable: true,
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-copy-btn]').exists()).toBe(true)
  })

  // 曾经的 bug: readProgress 在读 y 之前就因为"页面还撑不出滚动条"提前 return 0,
  // y 没被记成依赖, 之后滚动再也不会重算, 进度条永远停在 0 宽
  it('滚动后阅读进度条跟着变宽', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    const bar = wrapper.find('.z-999')
    expect(bar.exists()).toBe(true)
    expect(bar.attributes('style')).toContain('width: 0%')

    // jsdom 里 scrollHeight 恒为 0, 手动撑出一个可滚动的页面。
    // 注意不要动 innerHeight: 那是 readProgress 的另一个依赖, 改它会顺带
    // 触发重算, 就算漏了 y 也会算对, 这个用例就抓不到 bug 了
    const half = Math.round(window.innerHeight / 2)
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: window.innerHeight * 3,
      configurable: true,
    })
    // vueuse 的 useWindowScroll 底层读的是滚动元素的 scrollTop
    document.documentElement.scrollTop = half * 2
    window.dispatchEvent(new Event('scroll'))
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.readProgress).toBeCloseTo(50)
    expect(wrapper.find('.z-999').attributes('style')).toContain('width: 50%')

    // scrollHeight / scrollTop 是全局的, 留着会影响同文件后面的用例
    Reflect.deleteProperty(document.documentElement, 'scrollHeight')
    document.documentElement.scrollTop = 0
  })

  // 技术文章过期得快, 太久没更新要提醒读者
  it('文章太久没更新时给出提示', async () => {
    const old = new Date(Date.now() - 200 * 86400000).toISOString()
    api.getArticleDetail.mockResolvedValue({ code: 0, data: { ...article, updated_at: old } })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.staleDays).toBe(200)
    expect(wrapper.text()).toContain('本文最后更新于 200 天前')
  })

  it('最近更新过的文章不提示', async () => {
    const recent = new Date(Date.now() - 3 * 86400000).toISOString()
    api.getArticleDetail.mockResolvedValue({ code: 0, data: { ...article, updated_at: recent } })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.staleDays).toBe(0)
    expect(wrapper.text()).not.toContain('部分内容可能已经过时')
  })

  it('阅读进度按滚动比例计算, 不会越界', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    // jsdom 里 scrollHeight 是 0, 算不出比例时退回 0 而不是 NaN
    expect(wrapper.vm.readProgress).toBe(0)
  })

  it('接口失败时 loading 复位, 数据保持默认结构', async () => {
    api.getArticleDetail.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.data.id).toBe(0)
    expect(wrapper.vm.data.tags).toEqual([])
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('文章没加载出来')
  })

  // 重试时先清 loadError 会让旧文章内容顶着失败页重新出现, 也没有加载提示
  it('重试过程中保持失败提示, 不先显示旧内容', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.vm.loadError).toBe(false)

    api.getArticleDetail.mockRejectedValueOnce(new Error('boom'))
    await wrapper.vm.loadArticle()
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('文章没加载出来')

    let resolveRetry
    api.getArticleDetail.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.loading).toBe(true)
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('文章没加载出来')
    expect(wrapper.text()).not.toContain('重新加载')
    expect(wrapper.find('article').exists()).toBe(false)

    resolveRetry({ code: 0, data: { ...article } })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.find('article').exists()).toBe(true)
  })

  it('文章不存在或私密时跳 404, 其他错误留在原页', async () => {
    routerMock.replace.mockClear()
    api.getArticleDetail.mockRejectedValue({ code: 6002, message: '文章不存在或已设为私密' })
    let wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(routerMock.replace).toHaveBeenCalledWith('/404')

    routerMock.replace.mockClear()
    api.getArticleDetail.mockRejectedValue({ code: 1211, message: '操作太频繁' })
    wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(routerMock.replace).not.toHaveBeenCalled()
    expect(wrapper.vm.loadError).toBe(true)
  })

  it('后端返回空数据时不覆盖默认结构', async () => {
    api.getArticleDetail.mockResolvedValue({ code: 0, data: null })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.data.title).toBe('')
    expect(wrapper.vm.data.newest_articles).toEqual([])
    expect(wrapper.vm.loadError).toBe(true)
  })

  // is_favorite / favorite_count 按当前登录用户返回: 登录 / 退出后要重新拉文章
  it('登录或退出后重新拉取文章, 刷新收藏状态', async () => {
    const { useUserStore } = await import('@/store')
    const store = useUserStore()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(api.getArticleDetail).toHaveBeenCalledTimes(1)

    store.userInfo = { id: 1 }
    store.loggedIn = true
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalledTimes(2))
  })

  // 回归: 登录触发的补拉以前会把整篇正文换成骨架屏, 文档瞬间变矮,
  // 读者正在看的位置被浏览器夹到别处
  it('登录触发的补拉不清空正文, 也不闪骨架屏', async () => {
    const store = useUserStore()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.text()).toContain('第一篇')

    let resolve
    api.getArticleDetail.mockReturnValueOnce(new Promise((r) => {
      resolve = r
    }))
    store.userInfo = { id: 1 }
    store.loggedIn = true
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalledTimes(2))

    expect(wrapper.vm.loading).toBe(false)
    expect(wrapper.find('[data-article-skeleton]').exists()).toBe(false)
    expect(wrapper.text()).toContain('第一篇')

    resolve({ code: 0, data: { ...article, is_favorite: true, favorite_count: 4 } })
    await vi.waitFor(() => expect(wrapper.vm.data.is_favorite).toBe(true))
  })

  // 后台刷新失败不该把正在读的文章换成错误页
  it('登录触发的补拉失败时保留正文', async () => {
    const store = useUserStore()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    api.getArticleDetail.mockRejectedValueOnce(new Error('boom'))
    store.userInfo = { id: 2 }
    store.loggedIn = true
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalledTimes(2))
    await flushPromises()

    expect(wrapper.vm.loadError).toBe(false)
    expect(wrapper.vm.loading).toBe(false)
    expect(wrapper.text()).toContain('第一篇')
  })

  // 强刷时资料加载完成 (userId '' → 真实 id) 不是换账号: 首屏已经拉过详情,
  // 再拉一次只会丢掉第一个响应
  it('资料加载完成时不再重复拉取文章', async () => {
    const store = useUserStore()
    store.setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(api.getArticleDetail).toHaveBeenCalledTimes(1)

    store.userInfo = { ...store.userInfo, id: 7 }
    await flushPromises()

    expect(api.getArticleDetail).toHaveBeenCalledTimes(1)
  })

  // 旧 cookie 失效: 首屏拿到的是匿名 is_favorite, 登录态被重置后重新登录
  // 代际对不上, 必须补拉, 否则收藏按钮一直是未收藏 / 收藏数偏大
  it('旧 cookie 失效后重新登录会补拉文章收藏状态', async () => {
    const store = useUserStore()
    store.setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(api.getArticleDetail).toHaveBeenCalledTimes(1)

    // 拦截器收到 1201 后清掉登录态; 用户在弹窗里重新登录
    store.resetLoginState()
    store.setLoggedIn()
    store.userInfo = { ...store.userInfo, id: 7 }

    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalledTimes(2))
  })

  // 登录触发的重新请求和首屏请求可能同时在途: 先发的旧响应晚回来不能覆盖新数据
  it('登录后旧的首屏响应晚回来不覆盖新数据', async () => {
    const { useUserStore } = await import('@/store')
    const store = useUserStore()
    let resolveFirst
    api.getArticleDetail
      .mockReset()
      .mockImplementationOnce(() => new Promise((r) => {
        resolveFirst = r
      }))
      .mockResolvedValueOnce({ code: 0, data: { ...article, title: '登录后拉到的标题' } })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalledTimes(1))

    store.userInfo = { id: 1 }
    store.loggedIn = true
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(wrapper.vm.data.title).toBe('登录后拉到的标题'))

    resolveFirst({ code: 0, data: { ...article, title: '匿名旧响应' } })
    await flushPromises()
    expect(wrapper.vm.data.title).toBe('登录后拉到的标题')
  })

  // 结构化数据让搜索引擎把详情页识别成文章, 而不是普通网页
  it('写入 BlogPosting 与面包屑结构化数据', async () => {
    mountPage()

    await vi.waitFor(() => expect(document.getElementById('gvb-structured-data')).toBeTruthy())
    const schemas = JSON.parse(document.getElementById('gvb-structured-data').textContent)
    const posting = schemas.find(s => s['@type'] === 'BlogPosting')
    expect(posting.headline).toBe('第一篇')
    expect(posting.datePublished).toBe('2026-09-01T00:00:00Z')
    expect(posting.author.name).toBe('阵、雨')
    expect(posting.articleSection).toBe('项目')
    expect(posting.keywords).toEqual(['Go'])

    // 面包屑: 首页 > 分类 > 文章, 分类链接要带上分类 id
    const crumb = schemas.find(s => s['@type'] === 'BreadcrumbList')
    expect(crumb.itemListElement.map(e => e.name)).toEqual(['首页', '项目', '第一篇'])
    expect(crumb.itemListElement[1].item).toBe(`${window.location.origin}/categories/1`)
    expect(crumb.itemListElement[2].position).toBe(3)
  })

  // 必须在交给 v-html 之前就带上: 插进文档后浏览器已经开始下载, 再补 loading 没用
  it('正文图片在渲染前就带 loading="lazy"', async () => {
    api.getArticleDetail.mockResolvedValue({ code: 0, data: { ...article, content: '![图](/public/uploaded/big.png)' } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.vm.data.content).toContain('loading="lazy"')
    expect(wrapper.html()).toContain('loading="lazy"')
  })

  // 正文图片会被压到正文宽度, 点开看原图
  it('正文图片可点击放大', async () => {
    api.getArticleDetail.mockResolvedValue({
      code: 0,
      data: { ...article, content: '![架构图](/public/uploaded/a.png)' },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    const img = wrapper.find('.article-content img')
    expect(img.classes()).toContain('content-img-zoom')
    expect(img.attributes('tabindex')).toBe('0')
    expect(img.attributes('role')).toBe('button')
    expect(img.attributes('aria-label')).toBe('查看大图：架构图')

    // 拦截预加载的原图, 手动触发 onload 验证「先缩略图、后原图」的切换
    const OriginalImage = window.Image
    let preloader
    window.Image = class {
      get src() {
        return this.currentSrc
      }

      set src(value) {
        this.currentSrc = value
        preloader = this
      }
    }

    try {
      await img.trigger('click')
      await wrapper.vm.$nextTick()

      const dialog = document.body.querySelector('[role="dialog"][aria-label="查看大图"]')
      expect(dialog).not.toBeNull()
      // 原图还没到, 先显示正文里已经缓存的缩略图, 不是黑屏
      expect(dialog.querySelector('img').getAttribute('src')).toContain('/api/thumb')

      // 原图加载完成后换成原图
      expect(preloader).toBeTruthy()
      preloader.onload()
      await wrapper.vm.$nextTick()
      expect(dialog.querySelector('img').getAttribute('src')).toContain('/public/uploaded/a.png')
    }
    finally {
      window.Image = OriginalImage
    }
    wrapper.unmount()
  })

  // 宽表格不能把整页顶出横向滚动条: 渲染前包一层可横向滚动的容器
  it('正文表格在渲染前包上横向滚动容器', async () => {
    api.getArticleDetail.mockResolvedValue({
      code: 0,
      data: { ...article, content: '| 参数 | 说明 |\n| --- | --- |\n| a | b |' },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.data.content).toContain('table-scroll')
    const wrap = wrapper.find('.table-scroll')
    expect(wrap.exists()).toBe(true)
    expect(wrap.attributes('tabindex')).toBe('0')
    expect(wrap.find('table').exists()).toBe(true)
  })
})

describe('阅读位置记忆', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    api.getArticleDetail.mockReset().mockResolvedValue({ code: 0, data: { ...article } })
  })

  it('上次读到一半时提示继续阅读, 点关闭后不再提示', async () => {
    localStorage.setItem('blog-read-1', '42')
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.text()).toContain('上次读到 42%')
    await wrapper.find('button[aria-label="不再提示阅读位置"]').trigger('click')
    expect(wrapper.text()).not.toContain('上次读到')
    expect(localStorage.getItem('blog-read-1')).toBeNull()
  })

  it('几乎没读或读完了都不提示', async () => {
    localStorage.setItem('blog-read-1', '3')
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.text()).not.toContain('上次读到')
  })

  // 回归: 登录 / 退出会重新拉一次文章, 不能把用户刚关掉的提示又弹出来
  it('登录触发重新拉文章后不再提示上次读到', async () => {
    localStorage.setItem('blog-read-1', '42')
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.text()).toContain('上次读到 42%')

    await wrapper.find('button[aria-label="不再提示阅读位置"]').trigger('click')
    expect(wrapper.text()).not.toContain('上次读到')
    // 用户又读了一段, 进度重新写回本地
    localStorage.setItem('blog-read-1', '60')

    // 登录: userStore.userId 变化会触发重新拉取文章
    useUserStore().userInfo.id = 7
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.text()).not.toContain('上次读到 60%')
  })
})

// 回归: 滚动写入有 trailing 节流, 切到别的文章后才触发时不能把 A 的进度记到 B 上
describe('阅读位置写到当前文章', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    api.getArticleDetail.mockReset().mockResolvedValue({ code: 0, data: { ...article } })
  })

  it('加载后路由切到别的文章, 节流回调仍写回原来那篇', async () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 3000 })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    // 模拟用户滚动到 50%
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 1000 })
    Object.defineProperty(window, 'pageYOffset', { configurable: true, value: 1000 })
    document.documentElement.scrollTop = 1000
    window.dispatchEvent(new Event('scroll'))

    // 节流还没落地时切到文章 2 (组件被复用前 route 已经变了)
    routeState.params.id = '2'
    await new Promise(r => setTimeout(r, 1300))

    expect(localStorage.getItem('blog-read-1')).toBeTruthy()
    expect(localStorage.getItem('blog-read-2')).toBeNull()

    delete document.documentElement.scrollHeight
    routeState.params.id = '1'
  })

  // 已经离开文章页, 晚到的响应不能再改当前页面的标题, 也不能把人踢到 404
  it('卸载后晚到的响应不再改 meta 或跳 404', async () => {
    let resolve
    api.getArticleDetail.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalled())

    wrapper.unmount()
    document.title = '别的页面'
    resolve({ code: 0, data: { ...article, title: '已经离开的文章' } })
    await flushPromises()

    expect(document.title).toBe('别的页面')
    expect(document.getElementById('gvb-structured-data')?.textContent ?? '').not.toContain('已经离开的文章')
    expect(routerMock.replace).not.toHaveBeenCalled()

    let reject
    api.getArticleDetail.mockImplementationOnce(() => new Promise((_, rj) => {
      reject = rj
    }))
    const wrapper2 = mountPage()
    await vi.waitFor(() => expect(api.getArticleDetail).toHaveBeenCalledTimes(2))
    wrapper2.unmount()
    reject({ code: 6002 })
    await flushPromises()

    expect(routerMock.replace).not.toHaveBeenCalled()
  })

  // 桌宠默认停在左下角 (left:16 bottom:16, 高约 140, z-20), 会盖住移动端目录按钮:
  // 按钮要抬到桌宠上方, 且层级更高
  it('移动端目录按钮不会被桌宠盖住', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    const toc = wrapper.findAll('button').find(b => b.text().includes('目录'))
    expect(toc.classes()).toContain('bottom-44')
    expect(toc.classes()).toContain('z-30')
  })
})
