import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import LinkList from './LinkList.vue'

const links = [
  { id: 1, name: 'Gin', avatar: 'public/uploaded/a.png', address: 'https://gin-gonic.com', intro: 'Go 的 Web 框架' },
  { id: 2, name: 'Vue', avatar: '', address: 'https://cn.vuejs.org', intro: '渐进式框架' },
]

function mountList(linkList = links) {
  return mount(LinkList, { props: { linkList } })
}

describe('友链列表', () => {
  it('标题只说明数量, 不重复横幅上的"友情链接"', () => {
    const text = mountList().text()

    expect(text).toContain('共 2 位朋友')
    expect(text).not.toContain('友情链接')
  })

  it('渲染每个友链的名称、简介与外链', () => {
    const wrapper = mountList()

    expect(wrapper.findAll('a[target="_blank"]')).toHaveLength(2)
    expect(wrapper.text()).toContain('Gin')
    expect(wrapper.text()).toContain('Go 的 Web 框架')

    const a = wrapper.find('a')
    expect(a.attributes('href')).toBe('https://gin-gonic.com')
    expect(a.attributes('target')).toBe('_blank')
    // target=_blank 必须配 noopener, 否则新窗口能通过 window.opener 操作原页面
    expect(a.attributes('rel')).toContain('noopener')
  })

  // 友链多的时候不知道点哪个, 随机开一个外站
  it('可以随机逛逛友链', () => {
    window.open = vi.fn()
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    const wrapper = mountList()

    wrapper.findAll('button').find(button => button.text().includes('随机逛逛')).trigger('click')

    expect(window.open).toHaveBeenCalledWith('https://gin-gonic.com', '_blank', 'noopener,noreferrer')
    random.mockRestore()
  })

  it('只有一条友链时不显示随机按钮', () => {
    expect(mountList([links[0]]).text()).not.toContain('随机逛逛')
  })

  // 后台误填 / 老数据里的危险地址不能渲染成可点的外链
  it('非法地址只展示卡片, 不生成可点击的外链', () => {
    const wrapper = mountList([
      { id: 3, name: '坏链接', avatar: '', address: 'javascript:alert(1)', intro: '' },
      { id: 4, name: '正常', avatar: '', address: 'https://example.com', intro: '' },
    ])

    expect(wrapper.findAll('a')).toHaveLength(1)
    expect(wrapper.find('a').attributes('href')).toBe('https://example.com')

    const cards = wrapper.findAll('.theme-card')
    expect(cards).toHaveLength(2)
    expect(cards[0].element.tagName).not.toBe('A')
    expect(cards[0].html()).not.toContain('javascript:')
    expect(wrapper.text()).toContain('坏链接')
  })

  // 头像原来只写了 w-[65px], 图床挂掉或网络不通时高度是 0(实测 65x0),
  // 整行文字会跟着塌上去
  it('头像同时指定宽高, 不会因为加载失败塌成 0 高', () => {
    const img = mountList().find('img')

    expect(img.classes()).toContain('w-[65px]')
    expect(img.classes()).toContain('h-[65px]')
    expect(img.classes()).toContain('object-cover')
    // 有 alt 才能在加载失败时看出这是谁
    expect(img.attributes('alt')).toBe('Gin')
  })

  it('没有友链时展示空状态', () => {
    const wrapper = mountList([])

    expect(wrapper.findAll('a[target="_blank"]')).toHaveLength(0)
    expect(wrapper.text()).toContain('暂无友情链接')
    expect(wrapper.find('img[alt="暂无友情链接"]').exists()).toBe(true)
  })

  // 部署在子路径时空状态插图不能去站点根目录找
  it('空状态插图跟随构建的 base', () => {
    vi.stubEnv('BASE_URL', '/blog/')
    try {
      expect(mount(LinkList).find('img[alt="暂无友情链接"]').attributes('src')).toBe('/blog/images/empty_friend_link.svg')
    }
    finally {
      vi.unstubAllEnvs()
    }
  })

  it('默认 props 为空数组, 不传也不会崩', () => {
    const wrapper = mount(LinkList)
    expect(wrapper.text()).toContain('暂无友情链接')
  })
})
