import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import Copyright from './Copyright.vue'

function mountCopyright(article = {}) {
  return mount(Copyright, {
    props: { article },
    global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
  window.$message = { success: vi.fn(), error: vi.fn() }
})

describe('文章版权信息', () => {
  it('点复制按钮把当前链接写进剪贴板', async () => {
    const writeText = vi.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const wrapper = mountCopyright()
    await wrapper.find('button[aria-label="复制文章链接"]').trigger('click')
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(window.location.href))

    expect(window.$message.success).toHaveBeenCalledWith('链接已复制')
  })

  it('复制失败时给出提示而不是静默', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    })

    const wrapper = mountCopyright()
    await wrapper.find('button[aria-label="复制文章链接"]').trigger('click')
    await vi.waitFor(() => expect(window.$message.error).toHaveBeenCalled())

    expect(window.$message.error.mock.calls[0][0]).toContain('复制失败')
  })

  // 转载 / 翻译的文章填了原文地址, 版权说明里给出入口; 外链加上 nofollow
  it('转载文章在版权说明里给出原文链接', () => {
    const wrapper = mountCopyright({ original_url: 'https://example.com/post/1' })
    const link = wrapper.find('a[target="_blank"]')

    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('https://example.com/post/1')
    expect(link.attributes('rel')).toContain('nofollow')
    expect(link.attributes('rel')).toContain('noopener')
  })

  // 后台原文地址是自由输入, 不能让 javascript: 之类的伪协议进入 href
  it('非 http(s) 原文地址不渲染', () => {
    const wrapper = mountCopyright({ original_url: 'javascript:alert(1)' })

    expect(wrapper.text()).not.toContain('原文')
    expect(wrapper.find('a[href^="javascript"]').exists()).toBe(false)
  })
})
