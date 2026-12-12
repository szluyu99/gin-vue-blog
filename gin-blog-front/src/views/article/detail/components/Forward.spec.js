import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import Forward from './Forward.vue'

function mountForward(tagList = [], content = '', speechRate = 1) {
  return mount(Forward, {
    props: { tagList, content, speechRate },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

// 语音合成的最小桩, 记录读到的文本和停止调用
function installSpeech() {
  const spoken = []
  const cancel = vi.fn()
  window.speechSynthesis = {
    speak: (utterance) => { spoken.push(utterance) },
    cancel,
    getVoices: () => [],
  }
  window.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text
    }
  }
  return { spoken, cancel }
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

  // 朗读: 浏览器带语音合成时, 文章正文可以听
  it('有正文且浏览器支持时显示朗读按钮, 点击开始朗读', async () => {
    const { spoken } = installSpeech()
    try {
      const wrapper = mountForward([], '<p>第一段。</p><p>第二段。</p>')
      const button = wrapper.find('[data-speech]')
      expect(button.exists()).toBe(true)
      expect(button.attributes('aria-label')).toBe('朗读全文')

      await button.trigger('click')

      expect(spoken).toHaveLength(1)
      expect(spoken[0].text).toContain('第一段。')
      expect(window.$message.success).toHaveBeenCalledWith('开始朗读，共 1 段，再点一次停止')
      expect(button.attributes('aria-pressed')).toBe('true')
      // 声音可能晚一拍出来, 页面上要有看得见的状态
      expect(wrapper.find('[data-speech-status]').text()).toContain('1 / 1')
    }
    finally {
      delete window.speechSynthesis
      delete window.SpeechSynthesisUtterance
    }
  })

  // 语速跟随设置面板
  it('按传入的语速朗读', async () => {
    const { spoken } = installSpeech()
    try {
      const wrapper = mountForward([], '<p>内容。</p>', 1.2)
      await wrapper.find('[data-speech]').trigger('click')
      expect(spoken[0].rate).toBe(1.2)
    }
    finally {
      delete window.speechSynthesis
      delete window.SpeechSynthesisUtterance
    }
  })

  // 播放中再点一次停止, 不能又从头念一遍
  it('朗读中再点一次停止', async () => {
    const { spoken, cancel } = installSpeech()
    try {
      const wrapper = mountForward([], '<p>内容。</p>')
      const button = wrapper.find('[data-speech]')
      await button.trigger('click')

      await button.trigger('click')

      expect(cancel).toHaveBeenCalled()
      expect(spoken).toHaveLength(1)
      expect(window.$message.info).toHaveBeenCalledWith('已停止朗读')
      expect(button.attributes('aria-pressed')).toBe('false')
      expect(wrapper.find('[data-speech-status]').exists()).toBe(false)
    }
    finally {
      delete window.speechSynthesis
      delete window.SpeechSynthesisUtterance
    }
  })

  // 没有语音合成 / 没有正文时不给一个点了没反应的按钮
  it('没有正文或不支持语音合成时不显示朗读按钮', () => {
    expect(mountForward([], '').find('[data-speech]').exists()).toBe(false)

    installSpeech()
    try {
      expect(mountForward([], '').find('[data-speech]').exists()).toBe(false)
    }
    finally {
      delete window.speechSynthesis
      delete window.SpeechSynthesisUtterance
    }
  })

  // 离开文章页时要把正在读的声音停掉
  it('卸载时停止朗读', () => {
    const { cancel } = installSpeech()
    try {
      const wrapper = mountForward([], '<p>内容。</p>')
      wrapper.find('[data-speech]').trigger('click')
      wrapper.unmount()
      expect(cancel).toHaveBeenCalled()
    }
    finally {
      delete window.speechSynthesis
      delete window.SpeechSynthesisUtterance
    }
  })
})
