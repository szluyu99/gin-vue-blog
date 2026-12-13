import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { clearReadLater, toggleReadLater } from '@/composables/useReadLater'
import { useAppStore } from '@/store'
import AppFooter from './AppFooter.vue'

const caps = vi.hoisted(() => ({ liveStats: true, feed: true, scopedFeed: true, feedUrl: '/rss.xml' }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))

function mountFooter() {
  return mount(AppFooter, {
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('页脚', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    // 稍后读是模块级状态, 每条用例从空列表开始
    clearReadLater()
  })

  // 以前写死「2022 By 阵、雨」, 别人部署出来页脚还是原作者
  it('作者和起始年份来自站点配置', () => {
    const store = useAppStore()
    store.blog_config = { ...store.blog_config, website_author: '小明', website_createtime: '2020-05-01' }
    const wrapper = mountFooter()

    expect(wrapper.text()).toContain('By 小明')
    expect(wrapper.text()).toContain(`2020 - ${new Date().getFullYear()}`)
    expect(wrapper.text()).not.toContain('阵、雨')
  })

  it('没有备案号时不渲染备案链接, 建站时间无效时只显示今年', () => {
    const store = useAppStore()
    store.blog_config = { ...store.blog_config, website_createtime: '' }
    const wrapper = mountFooter()

    expect(wrapper.find('a[href="https://beian.miit.gov.cn/"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(String(new Date().getFullYear()))
    expect(wrapper.text()).not.toContain(' - ')
  })

  // 浅色主题的页脚是亮色渐变, 写死白字只有 2.2~2.4:1; 文字色要跟主题 token 走
  it('页脚文字使用主题文字色而不是写死白色', () => {
    const wrapper = mountFooter()
    const box = wrapper.find('.footer-wrap')

    expect(box.classes()).toContain('footer-text')
    expect(box.classes()).not.toContain('text-white/90')
  })

  it('配了备案号时显示链接', () => {
    const store = useAppStore()
    store.blogInfo = { ...store.blogInfo, blog_config: { website_record: '粤ICP备123号' } }
    const wrapper = mountFooter()

    expect(wrapper.find('a[href="https://beian.miit.gov.cn/"]').text()).toBe('粤ICP备123号')
  })

  // /rss.xml 由后端生成, 页脚给一个入口, 顺带补 index.html 之外的显式发现
  it('页脚有 RSS 订阅入口', () => {
    const wrapper = mountFooter()
    const feed = wrapper.find('a[href="/rss.xml"]')

    expect(feed.exists()).toBe(true)
    expect(feed.text()).toContain('RSS 订阅')
    expect(feed.attributes('aria-label')).toBe('RSS 订阅')
  })

  // 专栏页从页脚进: 文章里的专栏目录只覆盖正在读系列的人
  it('页脚有专栏入口', () => {
    const wrapper = mountFooter()
    const link = wrapper.find('a[href="/series"]')

    expect(link.exists()).toBe(true)
    expect(link.text()).toContain('专栏')
  })

  // 稍后读不要求登录, 入口放在全站页脚, 不进个人中心
  it('页脚有稍后读入口, 并显示本地有几篇', () => {
    const wrapper = mountFooter()
    const link = wrapper.find('a[href="/later"]')

    expect(link.exists()).toBe(true)
    expect(link.text()).toContain('稍后读')
    // 空列表不显示 0
    expect(link.text()).not.toContain('0')

    toggleReadLater({ id: 1, title: '第一篇' })
    toggleReadLater({ id: 2, title: '第二篇' })
    const withItems = mountFooter()
    expect(withItems.find('a[href="/later"]').text()).toContain('2')
  })
})

// RSS 入口按站点能力显示; 静态站的 RSS 由导出脚本生成在部署目录下, 不在站点根
describe('页脚 RSS 入口', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    Object.assign(caps, { feed: true, feedUrl: '/rss.xml' })
  })

  it('静态站的订阅地址跟着部署目录', () => {
    caps.feedUrl = '/blog/rss.xml'
    const wrapper = mountFooter()
    expect(wrapper.find('a[aria-label="RSS 订阅"]').attributes('href')).toBe('/blog/rss.xml')
  })

  it('没有 RSS 时不显示入口', () => {
    caps.feed = false
    expect(mountFooter().find('a[aria-label="RSS 订阅"]').exists()).toBe(false)
  })
})
