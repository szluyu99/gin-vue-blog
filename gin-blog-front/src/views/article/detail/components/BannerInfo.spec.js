import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import BannerInfo from './BannerInfo.vue'

// 能力开关: 默认是有后端的动态站, 单条用例切成静态站
const caps = vi.hoisted(() => ({ auth: true, comment: true, reaction: true, liveStats: true }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))
function asStatic(fn) {
  Object.assign(caps, { auth: false, comment: false, reaction: false })
  return Promise.resolve().then(fn).finally(() => Object.assign(caps, { auth: true, comment: true, reaction: true }))
}

const article = {
  id: 1,
  title: '第一篇',
  content: '<h1>标题</h1><p>正文正文正文</p>',
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-02T00:00:00Z',
  like_count: 3,
  view_count: 10,
  comment_count: 1,
  category: { id: 1, name: '项目' },
  tags: [{ id: 1, name: 'Go' }],
}

function mountInfo(props) {
  return mount(BannerInfo, {
    props: { article: { ...article, ...props } },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('文章详情横幅', () => {
  // 静态站没有评论区: 评论数和「跳到评论区」都不显示, 阅读量照常
  it('没有评论能力时不显示评论数', () => asStatic(() => {
    const wrapper = mountInfo()
    expect(wrapper.find('button[aria-label="跳到评论区"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('评论数')
    expect(wrapper.text()).toContain('阅读量')
  }))

  // 未分类文章 (详情页会把 category 兜底成 {}): 不能留一个空链接点进 /categories/undefined
  it('未分类文章不渲染分类链接', () => {
    const wrapper = mountInfo({ category: null })
    const hrefs = wrapper.findAll('a').map(a => a.attributes('href') ?? '')

    expect(hrefs.some(href => href.startsWith('/categories/'))).toBe(false)
    expect(wrapper.text()).not.toContain('项目')
  })
  it('统计字数时去掉 HTML 标签', () => {
    const wrapper = mountInfo()

    // 「标题正文正文正文」共 8 个字
    expect(wrapper.vm.wordNum).toBe(8)
    // 短文也至少显示 1 分钟, 以前会显示「0分钟」
    expect(wrapper.vm.readTime).toBe('1分钟')
  })

  it('&nbsp; 当成一个空格, 不按六个字符计数', () => {
    const wrapper = mountInfo({ content: 'a&nbsp;b' })

    expect(wrapper.vm.wordNum).toBe(3)
  })

  it('按 400 字每分钟估算阅读时间', () => {
    const wrapper = mountInfo({ content: '字'.repeat(1200) })

    expect(wrapper.vm.wordNum).toBe(1200)
    expect(wrapper.vm.readTime).toBe('3分钟')
  })

  // 回归: 标签多时手机横幅那一行不折行, 被 overflow:hidden 从右边裁掉
  it('手机端的分类和标签允许折行', () => {
    const wrapper = mountInfo({ tags: [{ id: 1, name: 'Go' }, { id: 2, name: 'Vue' }, { id: 3, name: 'TypeScript' }] })
    const tags = wrapper.find('[data-mobile-tags]')
    expect(tags.exists()).toBe(true)
    expect(tags.classes()).toEqual(expect.arrayContaining(['flex', 'flex-wrap']))
  })

  // 回归: 以前直接对 article.content 调 replace, 正文为空(草稿/导入的文章)会抛
  it('正文为空或缺失时不抛异常', () => {
    expect(() => mountInfo({ content: null })).not.toThrow()
    expect(() => mountInfo({ content: undefined })).not.toThrow()
    expect(mountInfo({ content: '' }).vm.wordNum).toBe(0)
  })

  // 看完页头想直接说两句: 点评论数滚到评论区
  it('点评论数跳到评论区', async () => {
    const target = document.createElement('div')
    target.id = 'comments'
    const scroll = vi.fn()
    target.scrollIntoView = scroll
    document.body.appendChild(target)

    const wrapper = mountInfo()
    await wrapper.findAll('button[aria-label="跳到评论区"]')[0].trigger('click')

    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }))
    target.remove()
  })
})

// 静态站的阅读量是导出时的快照, 不会再涨: 不展示, 其他信息照常
describe('文章详情横幅的阅读量', () => {
  it('阅读量实时时显示', () => {
    caps.liveStats = true
    expect(mountInfo().text()).toContain('阅读量')
  })

  // 手机端那一行阅读量打头; 不展示阅读量时评论数前面不能留一个悬空的「|」
  it('不展示阅读量时手机端评论数前没有分隔符', () => {
    caps.liveStats = false
    try {
      const row = mountInfo().findAll('div').find(d => d.text().startsWith('评论数') || d.text().startsWith('|'))
      expect(row?.text().startsWith('评论数')).toBe(true)
    }
    finally {
      caps.liveStats = true
    }
  })

  it('静态站不显示阅读量', () => {
    caps.liveStats = false
    try {
      const wrapper = mountInfo()
      expect(wrapper.text()).not.toContain('阅读量')
      expect(wrapper.text()).toContain('阅读时长')
    }
    finally {
      caps.liveStats = true
    }
  })
})
