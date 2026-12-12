import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { copyText } from '@/utils/clipboard'

import Catalogue from './Catalogue.vue'

vi.mock('@/utils/clipboard', () => ({ copyText: vi.fn() }))

// 用真实 DOM 造一段正文, 组件靠 querySelectorAll 解析标题
function makePreview(html) {
  const el = document.createElement('div')
  el.innerHTML = html
  document.body.appendChild(el)
  return el
}

function mountCatalogue(previewRef) {
  return mount(Catalogue, { props: { previewRef } })
}

describe('文章目录', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    copyText.mockReset()
    delete window.$message
    // 地址里的 hash 会在挂载时触发定位, 别带到下一条用例
    window.history.replaceState(null, '', '/')
  })

  it('按标题层级生成缩进', () => {
    const preview = makePreview('<h1>一级</h1><h2>二级</h2><h3>三级</h3><h2>另一个二级</h2>')
    const wrapper = mountCatalogue(preview)

    expect(wrapper.vm.anchors.map(a => a.name)).toEqual(['一级', '二级', '三级', '另一个二级'])
    expect(wrapper.vm.anchors.map(a => a.indent)).toEqual([0, 1, 2, 1])
  })

  it('只有二三级标题时缩进从 0 开始', () => {
    const preview = makePreview('<h2>二级</h2><h3>三级</h3>')
    const wrapper = mountCatalogue(preview)

    expect(wrapper.vm.anchors.map(a => a.indent)).toEqual([0, 1])
  })

  it('重名标题也能生成不同的 id', () => {
    const preview = makePreview('<h2>安装</h2><h2>安装</h2>')
    const wrapper = mountCatalogue(preview)

    const ids = wrapper.vm.anchors.map(a => a.id)
    expect(new Set(ids).size).toBe(2)
    // id 写回到了真实的 DOM 节点上, 点击时靠它定位
    expect(document.getElementById(ids[0])).not.toBeNull()
    expect(document.getElementById(ids[1])).not.toBeNull()
  })

  // 以前 hTags 用过滤后的列表算层级, 但循环用的是未过滤的标题,
  // markdown 里写了 ## 却没写文字时目录里会多出一行空白
  it('空标题不进目录', () => {
    const preview = makePreview('<h2>正常标题</h2><h2>   </h2><h3></h3>')
    const wrapper = mountCatalogue(preview)

    expect(wrapper.vm.anchors).toHaveLength(1)
    expect(wrapper.vm.anchors[0].name).toBe('正常标题')
  })

  // 手机上目录放在抽屉里, 标题由抽屉给, 目录本身不再重复一个
  it('hideHeader 时不渲染自带的标题', async () => {
    const preview = makePreview('<h2>安装</h2>')
    const wrapper = mount(Catalogue, { props: { previewRef: preview, hideHeader: true } })
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain('目录')
    expect(wrapper.vm.anchors).toHaveLength(1)
    expect(wrapper.vm.anchors[0].name).toBe('安装')
  })

  it('正文里没有标题时目录为空', () => {
    const preview = makePreview('<p>只有正文</p>')
    const wrapper = mountCatalogue(preview)

    expect(wrapper.vm.anchors).toEqual([])
    expect(wrapper.text()).toContain('目录')
  })

  // 正文还没渲染出来时父组件可能传进 null
  it('previewRef 为 null 时不抛异常', () => {
    expect(() => mountCatalogue(null)).not.toThrow()
  })

  // 目录项以前是 div, 键盘用户按不到; 现在是有 href 的链接, 能 Tab / 回车,
  // 中键和右键也能新开或复制到这一节
  it('目录项是链接, 点了定位并把这一节写进地址', async () => {
    const preview = makePreview('<h2>安装</h2>')
    const wrapper = mountCatalogue(preview)
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo
    const replaceState = vi.spyOn(window.history, 'replaceState')
    await wrapper.vm.$nextTick()

    const link = wrapper.find('a')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('#%E5%AE%89%E8%A3%85-0')

    await link.trigger('click')

    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
    expect(replaceState).toHaveBeenCalledTimes(1)
    expect(replaceState.mock.calls[0][2]).toBe('#%E5%AE%89%E8%A3%85-0')
    expect(window.location.hash).toBe('#%E5%AE%89%E8%A3%85-0')
    expect(wrapper.emitted('navigate')[0]).toEqual([wrapper.vm.anchors[0].id])
    replaceState.mockRestore()
  })

  // 别人分享的 /article/1#小节 链接: 标题 id 是运行时生成的, 浏览器自己跳不过来
  it('打开带 #标题 的链接时直接定位到该小节', () => {
    const preview = makePreview('<h2>安装</h2>')
    window.history.replaceState(null, '', '#%E5%AE%89%E8%A3%85-0')
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo

    const wrapper = mountCatalogue(preview)

    // 首次定位不用平滑动画, 直接停在目标位置
    expect(scrollTo).toHaveBeenCalledWith({ behavior: 'auto', top: -40 })
    expect(wrapper.vm.selectAnchor).toBe('安装-0')
  })

  // 正文封面 / 字体加载前标题还会往下挪, 600ms 后再对齐一次; 用户自己滚了就不抢
  it('初次定位后布局变化时再对齐一次, 用户滚动后不再干预', () => {
    const preview = makePreview('<h2>安装</h2>')
    window.history.replaceState(null, '', '#%E5%AE%89%E8%A3%85-0')
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo

    vi.useFakeTimers()
    try {
      const wrapper = mountCatalogue(preview)
      expect(scrollTo).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(600)
      expect(scrollTo).toHaveBeenCalledTimes(2)

      // 卸载后不再有第二次对齐
      wrapper.unmount()
      scrollTo.mockClear()
      vi.advanceTimersByTime(600)
      expect(scrollTo).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('用户先滚动了就不在 600ms 后把页面拉回去', () => {
    const preview = makePreview('<h2>安装</h2>')
    window.history.replaceState(null, '', '#%E5%AE%89%E8%A3%85-0')
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo

    vi.useFakeTimers()
    try {
      mountCatalogue(preview)
      window.dispatchEvent(new Event('wheel'))
      scrollTo.mockClear()

      vi.advanceTimersByTime(600)
      expect(scrollTo).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })

  // 带 #标题 打开后 600ms 内点了别的目录项: 那次对齐不能把页面拽回原小节
  it('点了别的目录项后不再执行打开时的延迟对齐', () => {
    const preview = makePreview('<h2>安装</h2><h2>使用</h2>')
    window.history.replaceState(null, '', '#%E5%AE%89%E8%A3%85-0')
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo

    vi.useFakeTimers()
    try {
      const wrapper = mountCatalogue(preview)
      expect(scrollTo).toHaveBeenCalledTimes(1)

      wrapper.vm.handleClickAnchor(wrapper.vm.anchors[1].id)
      expect(scrollTo).toHaveBeenCalledTimes(2)
      scrollTo.mockClear()

      vi.advanceTimersByTime(600)
      // 没有任何滚动再发生, 页面停在刚点的那一节
      expect(scrollTo).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('地址里的 hash 对不上任何标题时不滚动', () => {
    const preview = makePreview('<h2>安装</h2>')
    window.history.replaceState(null, '', '#%E4%B8%8D%E5%AD%98%E5%9C%A8-9')
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo

    mountCatalogue(preview)

    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('点击目录项滚动到对应标题', () => {
    const preview = makePreview('<h2>安装</h2>')
    const wrapper = mountCatalogue(preview)
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo

    wrapper.vm.handleClickAnchor(wrapper.vm.anchors[0].id)
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
    // 手机端的抽屉靠这个事件关闭自己
    expect(wrapper.emitted('navigate')[0]).toEqual([wrapper.vm.anchors[0].id])

    // 找不到元素时直接返回, 不抛异常
    scrollTo.mockClear()
    expect(() => wrapper.vm.handleClickAnchor('不存在的-id')).not.toThrow()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  // 系统开了「减少动态效果」时不要长距离平滑滚动
  it('prefers-reduced-motion 时直接跳转', () => {
    const preview = makePreview('<h2>安装</h2>')
    const wrapper = mountCatalogue(preview)
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo
    const original = window.matchMedia
    window.matchMedia = vi.fn().mockReturnValue({ matches: true })

    try {
      wrapper.vm.handleClickAnchor(wrapper.vm.anchors[0].id)
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }))
    }
    finally {
      window.matchMedia = original
    }
  })

  // 分享某一小节时不用翻目录: 标题右边悬停出现 #, 点击复制整节地址
  it('标题带 # 锚点, 点击复制本节链接', async () => {
    const preview = makePreview('<h2>安装</h2>')
    mountCatalogue(preview)
    const heading = preview.querySelector('h2')
    const link = heading.querySelector('.heading-anchor')

    expect(link).not.toBeNull()
    expect(link.getAttribute('href')).toBe('#%E5%AE%89%E8%A3%85-0')
    expect(link.getAttribute('aria-label')).toContain('安装')

    copyText.mockResolvedValue()
    window.$message = { success: vi.fn(), info: vi.fn() }
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledWith(
      `${window.location.href.split('#')[0]}#%E5%AE%89%E8%A3%85-0`,
    ))
    expect(window.$message.success).toHaveBeenCalledWith('本节链接已复制')
  })

  // 侧栏和手机抽屉会先后解析同一份正文: 第二次不能把 # 读进名字, 也不能再挂一个
  it('重复解析正文时目录名不带 #, 锚点也只挂一次', () => {
    const preview = makePreview('<h2>安装</h2>')
    const sidebar = mountCatalogue(preview)
    const drawer = mount(Catalogue, { props: { previewRef: preview, hideHeader: true } })

    expect(sidebar.vm.anchors[0].name).toBe('安装')
    expect(drawer.vm.anchors[0].name).toBe('安装')
    expect(preview.querySelectorAll('.heading-anchor')).toHaveLength(1)
  })

  // 宽屏侧栏目录超高时自己滚; 手机抽屉里由抽屉负责滚动, 不再套一层
  it('只有侧栏目录限制高度, 抽屉里不限', () => {
    const preview = makePreview('<h2>安装</h2>')
    const sidebar = mountCatalogue(preview)
    expect(sidebar.find('.card-view').classes()).toContain('catalogue-scroll')

    const drawer = mount(Catalogue, { props: { previewRef: preview, hideHeader: true } })
    expect(drawer.find('.card-view').classes()).not.toContain('catalogue-scroll')
  })
})
