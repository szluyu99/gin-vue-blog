import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { clearReadLater, hasReadLater } from '@/composables/useReadLater'
import { clearPosition, savePosition } from '@/utils/readingProgress'

import ArticleCard from './ArticleCard.vue'

const article = {
  id: 1,
  title: '第一篇',
  content: '摘要',
  img: 'public/uploaded/a.png',
  created_at: '2026-09-01T00:00:00Z',
  category: { id: 1, name: '后端' },
  tags: [{ id: 1, name: 'Go' }],
}

function mountCard(props) {
  return mount(ArticleCard, {
    props: { idx: 0, article, ...props },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('首页文章卡片', () => {
  beforeEach(() => {
    clearReadHistory()
    clearReadLater()
  })

  // 首页看到想读的, 不用点进文章就能收进稍后读
  it('两种卡片都能直接加入稍后读', async () => {
    for (const idx of [0, 1]) {
      clearReadLater()
      const wrapper = mountCard({ idx })
      const button = wrapper.find('button[aria-label="稍后读：第一篇"]')
      expect(button.exists()).toBe(true)

      await button.trigger('click')
      expect(hasReadLater(1)).toBe(true)
    }
  })

  // 读过之后回到首页, hero 和列表行都要能看出这篇点过了
  it('读过的文章在两种卡片上都标已读', () => {
    recordReadHistory(article)
    for (const idx of [0, 1]) {
      expect(mountCard({ idx }).text()).toContain('已读')
    }
    // 没读过的文章不标
    expect(mountCard({ article: { ...article, id: 2 } }).text()).not.toContain('已读')
  })

  // 读到一半的文章, 卡片上直接显示读到哪了, 比只写「已读」有用
  it('读到一半时显示阅读进度', () => {
    recordReadHistory(article)
    savePosition(1, 42)
    for (const idx of [0, 1]) {
      expect(mountCard({ idx }).text()).toContain('读到 42%')
    }
    clearPosition(1)
  })

  // 曾经写的是 article.is_top === 1, 而后端 Article.IsTop 是 bool(JSON 里 true/false),
  // 所以真实接口下置顶标记永远不显示 —— mock 数据当时是 0/1, 恰好掩盖了这个问题
  it('置顶文章显示置顶标记', () => {
    expect(mountCard({ article: { ...article, is_top: true } }).text()).toContain('置顶')
  })

  it('非置顶文章不显示置顶标记', () => {
    expect(mountCard({ article: { ...article, is_top: false } }).text()).not.toContain('置顶')
    // 字段缺失也不能显示
    expect(mountCard().text()).not.toContain('置顶')
  })

  // 列表里直接看到要读多久, 不用点进详情才知道; hero 和列表行都要有
  it('两种卡片都显示阅读时长', () => {
    for (const idx of [0, 1]) {
      const wrapper = mountCard({ idx, article: { ...article, content: `<p>${'字'.repeat(800)}</p>` } })

      expect(wrapper.text()).toContain('约 2 分钟')
    }
  })

  // 列表接口的 content 只有摘要, 优先用后端算好的时长
  it('优先使用后端算好的阅读时长', () => {
    const wrapper = mountCard({ article: { ...article, content: '只有摘要', reading_minutes: 9 } })
    expect(wrapper.text()).toContain('约 9 分钟')
  })

  // hero 图是首屏 LCP: 本地上传的图给出多档宽度, 外链图不拼 srcset
  it('hero 图按视口给出多档宽度', () => {
    const local = mountCard({ idx: 0 }).find('img')
    expect(local.attributes('srcset')).toContain('640w')
    expect(local.attributes('srcset')).toContain('1280w')
    expect(local.attributes('sizes')).toContain('100vw')

    const external = mountCard({ idx: 0, article: { ...article, img: 'https://cdn.example.com/a.png' } }).find('img')
    expect(external.attributes('srcset')).toBeUndefined()

    // 列表行的小图本来就用 640, 不需要 srcset
    expect(mountCard({ idx: 1 }).find('img').attributes('srcset')).toBeUndefined()
  })

  it('渲染标题、分类与标签, 链接指向详情页', () => {
    const wrapper = mountCard()

    expect(wrapper.text()).toContain('第一篇')
    expect(wrapper.text()).toContain('后端')
    expect(wrapper.text()).toContain('Go')
    expect(wrapper.find('a').attributes('href')).toBe('/article/1')
  })

  // 专栏文章在首页就能看出属于哪个系列, 点进去是专栏页
  it('专栏文章显示专栏链接', () => {
    for (const idx of [0, 1]) {
      const wrapper = mountCard({ idx, article: { ...article, series: 'Go 进阶' } })
      const link = wrapper.find('a[href="/series?name=Go%20%E8%BF%9B%E9%98%B6"]')

      expect(link.exists()).toBe(true)
      expect(link.text()).toContain('Go 进阶')
    }
  })

  // 未分类文章: 不能留一个空的分类链接, 点了会进 /categories/undefined 的空页面
  it('未分类文章不渲染分类链接和多余的分隔符', () => {
    for (const idx of [0, 1]) {
      const wrapper = mountCard({ idx, article: { ...article, category_id: 0, category: null } })
      const hrefs = wrapper.findAll('a').map(a => a.attributes('href') ?? '')

      expect(hrefs.some(href => href.startsWith('/categories/'))).toBe(false)
      expect(hrefs.some(href => href.includes('undefined'))).toBe(false)
    }
  })

  // 封面原来是默认的 object-fit: fill(实测), 比例不一致的封面会被拉伸变形
  it('封面图不拉伸, 并给出 alt', () => {
    const img = mountCard().find('img')

    expect(img.classes()).toContain('object-cover')
    expect(img.attributes('alt')).toBe('第一篇')
    // 首图是 LCP 候选, 用 eager; 列表行的小图仍然懒加载
    expect(img.attributes('loading')).toBe('eager')
    expect(mountCard({ idx: 1 }).find('img').attributes('loading')).toBe('lazy')
  })

  // 首篇是 hero, 其余是列表行; 两种都放在主题卡片底上,
  // 列表行直接铺在页面背景上会显得像半透明的未加载区域
  it('首篇做大图 hero, 其余是卡片式列表行', () => {
    const first = mountCard({ idx: 0 })
    expect(first.find('[data-hero="true"]').classes()).toContain('theme-card')

    const rest = mountCard({ idx: 1 })
    expect(rest.find('[data-hero="true"]').exists()).toBe(false)
    expect(rest.find('article').classes()).toEqual(expect.arrayContaining(['theme-card', 'theme-card-hover']))
    expect(rest.find('article').classes()).not.toContain('border-b')
  })

  // 封面故事在宽屏改成左图右文; 首图是 LCP 候选, 不能再懒加载
  it('封面故事宽屏左图右文, 首图高优先级加载', () => {
    const hero = mountCard({ idx: 0 })
    const img = hero.find('img')

    expect(hero.find('article').classes()).toContain('grid')
    expect(img.attributes('loading')).toBe('eager')
    expect(img.attributes('fetchpriority')).toBe('high')
  })
})
