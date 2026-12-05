import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import Copyright from './Copyright.vue'

function mountCopyright() {
  return mount(Copyright, {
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
})
