import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAppStore } from '@/store'
import AboutPage from './index.vue'

const caps = vi.hoisted(() => ({ liveStats: true, feed: true, scopedFeed: true, feedUrl: '/rss.xml' }))
vi.mock('@/data/capabilities', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))

vi.mock('@/api', () => ({
  default: { about: vi.fn() },
}))

vi.mock('@/utils/mathjax', () => ({
  typesetMath: vi.fn().mockResolvedValue(undefined),
  hasMath: () => false,
}))

function mountPage() {
  return mount(AboutPage, {
    global: {
      stubs: {
        BannerPage: { props: ['loading'], template: '<div :data-loading="String(loading)"><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  })
}

describe('关于我', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.about.mockReset().mockResolvedValue({ code: 0, data: '# 关于我\n\n正文' })
  })

  it('markdown 内容被解析成 HTML', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.html).toContain('<h1'))
  })

  // 关于页的插图也能点开看原图, 和文章正文一致
  it('正文图片标记为可放大', async () => {
    api.about.mockResolvedValue({ code: 0, data: '![博主](/public/uploaded/me.png)' })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.html).toContain('content-img-zoom'))

    const img = wrapper.find('article img')
    expect(img.attributes('tabindex')).toBe('0')
    expect(img.attributes('aria-label')).toBe('查看大图：博主')

    await img.trigger('click')
    await wrapper.vm.$nextTick()
    expect(document.body.querySelector('[role="dialog"][aria-label="查看大图"]')).not.toBeNull()
    wrapper.unmount()
  })

  // 关于页也可能贴参数表, 和文章正文一样不能把手机页面顶宽
  it('正文表格包上横向滚动容器', async () => {
    api.about.mockResolvedValue({
      code: 0,
      data: '| 参数 | 说明 |\n| --- | --- |\n| a | b |',
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.html).toContain('table-scroll'))

    const wrap = wrapper.find('.table-scroll')
    expect(wrap.exists()).toBe(true)
    expect(wrap.attributes('role')).toBe('region')
    expect(wrap.find('table').exists()).toBe(true)
  })

  it('接口失败或内容为空都不抛异常', async () => {
    api.about.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.about).toHaveBeenCalled())
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.html).toBe('')

    api.about.mockResolvedValue({ code: 0, data: null })
    const wrapper2 = mountPage()
    await vi.waitFor(() => expect(api.about).toHaveBeenCalledTimes(2))
    await wrapper2.vm.$nextTick()
    expect(wrapper2.vm.html).toBe('')
  })

  // 后台还没填「关于我」时, 页面上只剩一张头像, 看着像坏了
  it('内容为空时给出提示', async () => {
    api.about.mockResolvedValue({ code: 0, data: '' })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.text()).toContain('博主还没有填写关于信息')
  })

  it('有内容时不显示空状态提示', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.html).toContain('<h1'))
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain('博主还没有填写关于信息')
  })

  // 这页原来只有一张头像加一段正文, 空得慌; 名片区复用的都是已有数据
  it('名片区展示作者信息、社交链接与统计', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.html).toContain('<h1'))

    const appStore = useAppStore()
    appStore.blog_config = {
      website_author: '阵雨',
      website_intro: '往事随风而去',
      website_avatar: '/images/common/header.jpeg',
      github: 'https://github.com/szluyu99',
      gitee: 'https://gitee.com/szluyu99',
      qq: '123456789',
    }
    appStore.blogInfo = { article_count: 13, category_count: 3, tag_count: 6, view_count: 42 }
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('阵雨')
    expect(wrapper.text()).toContain('往事随风而去')

    // 三项统计各自链到对应页面, 访问量没有对应页面所以不做链接
    const hrefs = wrapper.findAll('a').map(a => a.attributes('href'))
    expect(hrefs).toContain('/archives')
    expect(hrefs).toContain('/categories')
    expect(hrefs).toContain('/tags')
    expect(hrefs).toContain('https://github.com/szluyu99')
    expect(wrapper.text()).toContain('13')
    expect(wrapper.text()).toContain('42')
  })

  // 外链一律要带 noopener, 否则新窗口能通过 window.opener 操作原页面
  it('社交外链带 noopener', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.html).toContain('<h1'))

    // 没配置的社交账号现在不渲染图标, 先补上三个再检查外链属性
    const appStore = useAppStore()
    appStore.blog_config = {
      github: 'https://github.com/szluyu99',
      gitee: 'https://gitee.com/szluyu99',
      qq: '123456789',
    }
    await wrapper.vm.$nextTick()

    const external = wrapper.findAll('a').filter(a => a.attributes('target') === '_blank')
    expect(external.length).toBe(3)
    for (const a of external) {
      expect(a.attributes('rel')).toContain('noopener')
    }
  })

  // 没配置的社交账号原来渲染成 <a href="">, 点了只会刷新当前页
  it('未配置社交账号时不渲染图标', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.html).toContain('<h1'))

    const appStore = useAppStore()
    appStore.blog_config = {}
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('a').filter(a => a.attributes('target') === '_blank')).toHaveLength(0)
  })

  // 回归: 以前是 const { blogConfig } = useAppStore(), blogConfig 是 getter 且
  // store 里 blog_config 整体重新赋值, 解构后拿到的是旧对象, 接口回来后头像不更新
  it('站点配置后到也能更新头像', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.html).toContain('<h1'))

    const appStore = useAppStore()
    appStore.blog_config = { website_avatar: '/images/common/header.jpeg' }
    await wrapper.vm.$nextTick()

    expect(wrapper.find('img').attributes('src')).toBe('/images/common/header.jpeg')
  })

  // 断网时不能把「加载失败」显示成「博主还没有填写关于信息」
  it('接口失败时显示失败提示和重试, 不显示空内容文案', async () => {
    api.about.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('关于我的内容没加载出来')
    expect(wrapper.text()).not.toContain('博主还没有填写关于信息')
  })

  it('失败后点重试能恢复内容', async () => {
    api.about.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.about.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await wrapper.vm.$nextTick()

    // 重试在途时失败提示和按钮加载态都保留, 不先闪回空内容
    expect(wrapper.vm.loading).toBe(true)
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('关于我的内容没加载出来')
    // BannerPage 不能因为 loading=true 把整个 slot 换成骨架屏, 否则失败提示和
    // 重试按钮在真实浏览器里被整体卸载
    expect(wrapper.find('[data-loading]').attributes('data-loading')).toBe('false')

    resolveRetry({ code: 0, data: '# 关于我\n\n回来了' })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.vm.html).toContain('回来了')
  })

  // 已经离开关于页, 晚到的响应不能改新页面的标题/描述
  it('卸载后晚到的响应不再写页面 meta', async () => {
    let resolve
    api.about.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.about).toHaveBeenCalled())

    wrapper.unmount()
    document.title = '别的页面'
    resolve({ code: 0, data: '# 关于我\n\n已经离开' })
    await flushPromises()

    expect(document.title).toBe('别的页面')
  })
})

// 静态站的访问量是导出时的快照, 不展示; 剩下三项排成三列
describe('关于页的访问量', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.about.mockReset().mockResolvedValue({ code: 0, data: '正文' })
  })

  it('静态站不显示访问量', async () => {
    caps.liveStats = false
    try {
      const wrapper = mountPage()
      await flushPromises()
      expect(wrapper.text()).not.toContain('访问')
      expect(wrapper.find('.grid-cols-3').exists()).toBe(true)
    }
    finally {
      caps.liveStats = true
    }
  })

  it('正常部署显示访问量', async () => {
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.text()).toContain('访问')
    expect(wrapper.find('.grid-cols-4').exists()).toBe(true)
  })
})
