import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import Forward from './Forward.vue'

function mountForward(tagList = []) {
  return mount(Forward, {
    props: { tagList },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('文章分享', () => {
  beforeEach(() => {
    window.$message = { success: vi.fn(), info: vi.fn() }
    window.open = vi.fn()
    window.print = vi.fn()
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue() },
    })
  })

  it('标签链接和四个分享按钮都渲染出来', () => {
    const wrapper = mountForward([{ id: 1, name: 'Go' }])

    expect(wrapper.find('a').attributes('href')).toBe('/tags/1?name=Go')
    expect(wrapper.findAll('button[aria-label^="分享到"]')).toHaveLength(4)
  })

  it('微博分享带上编码后的地址和标题', async () => {
    const wrapper = mountForward()

    await wrapper.find('button[aria-label="分享到微博"]').trigger('click')

    const link = window.open.mock.calls[0][0]
    expect(link).toContain('https://service.weibo.com/share/share.php')
    expect(link).toContain(encodeURIComponent(window.location.href))
    expect(link).toContain(encodeURIComponent(document.title))
    expect(window.open).toHaveBeenCalledWith(link, '_blank', 'noopener,noreferrer')
  })

  // 桌面没有系统分享面板, 给一个通用的复制入口
  it('点复制链接把当前地址写进剪贴板', async () => {
    const wrapper = mountForward()
    await wrapper.find('button[aria-label="复制文章链接"]').trigger('click')

    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(window.location.href))
    expect(window.$message.success).toHaveBeenCalledWith('链接已复制')
  })

  // 存 PDF / 纸质收藏时直接调起浏览器打印, 打印样式已经处理过
  it('可以一键打印文章', async () => {
    const wrapper = mountForward()
    await wrapper.find('button[aria-label="打印文章"]').trigger('click')

    expect(window.print).toHaveBeenCalledTimes(1)
  })

  // 写笔记 / 转发时直接用 Markdown 链接, 不用复制完再手动排版
  it('可以复制 Markdown 格式的链接', async () => {
    document.title = '第一篇 - 博客'
    const wrapper = mountForward()
    await wrapper.find('button[aria-label="复制 Markdown 链接"]').trigger('click')

    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      `[第一篇 - 博客](${window.location.href})`,
    ))
    expect(window.$message.success).toHaveBeenCalledWith('Markdown 链接已复制')
    document.title = ''
  })

  it('剪贴板不可用时提示手动复制', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    const wrapper = mountForward()
    await wrapper.find('button[aria-label="复制文章链接"]').trigger('click')

    await vi.waitFor(() => expect(window.$message.info).toHaveBeenCalledWith('请复制浏览器地址栏的链接'))
  })

  it('微信没有网页入口, 复制链接并提示', async () => {
    const wrapper = mountForward()

    await wrapper.find('button[aria-label="分享到微信"]').trigger('click')
    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(window.location.href))

    expect(window.open).not.toHaveBeenCalled()
    expect(window.$message.success).toHaveBeenCalled()
  })

  // 手机浏览器有系统分享面板时多一个入口, 桌面不支持就不渲染
  it('支持系统分享时多一个按钮, 调用 navigator.share', async () => {
    const share = vi.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'share', { configurable: true, value: share })
    try {
      const wrapper = mountForward()
      const button = wrapper.find('button[aria-label="系统分享"]')
      expect(button.exists()).toBe(true)

      await button.trigger('click')
      expect(share).toHaveBeenCalledWith({ title: document.title, url: window.location.href })
    }
    finally {
      delete navigator.share
    }
  })

  it('不支持系统分享时不显示按钮', () => {
    const wrapper = mountForward()
    expect(wrapper.find('button[aria-label="系统分享"]').exists()).toBe(false)
  })

  it('复制失败时退回提示, 不抛未捕获异常', async () => {
    navigator.clipboard.writeText.mockRejectedValue(new Error('denied'))
    const wrapper = mountForward()

    await wrapper.find('button[aria-label="分享到微信"]').trigger('click')
    await vi.waitFor(() => expect(window.$message.info).toHaveBeenCalled())
  })
})
