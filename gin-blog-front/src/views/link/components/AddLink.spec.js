import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { copyText } from '@/utils/clipboard'

import AddLink from './AddLink.vue'

vi.mock('@/utils/clipboard', () => ({ copyText: vi.fn() }))

describe('申请友链', () => {
  beforeEach(() => {
    copyText.mockReset().mockResolvedValue()
    window.$message = { success: vi.fn(), info: vi.fn() }
  })

  // 申请要按固定格式贴信息, 手抄容易漏; 模板直接复制
  it('可以复制友链信息模板', async () => {
    const wrapper = mount(AddLink)

    await wrapper.find('button').trigger('click')

    const text = copyText.mock.calls[0][0]
    expect(text).toContain('名称：')
    expect(text).toContain('简介：')
    expect(text).toContain('链接：')
    expect(text).toContain('头像：')
    expect(window.$message.success).toHaveBeenCalledWith('友链信息模板已复制')
  })

  it('复制失败时提示手动选择', async () => {
    copyText.mockRejectedValue(new Error('denied'))
    const wrapper = mount(AddLink)

    await wrapper.find('button').trigger('click')

    await vi.waitFor(() => expect(window.$message.info).toHaveBeenCalledWith('复制失败，请手动选择上面的信息'))
  })
})
