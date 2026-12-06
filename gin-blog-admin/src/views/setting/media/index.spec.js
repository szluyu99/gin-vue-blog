import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'

import MediaPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getUploads: vi.fn(),
    deleteUploads: vi.fn(),
  },
}))

function mountPage() {
  return mount(MediaPage, {
    global: { stubs: { CommonPage: { template: '<div><slot /></div>' } } },
  })
}

const item = {
  id: 1,
  name: 'cover.png',
  url: '/public/uploaded/cover.png',
  size: 2048,
  created_at: '2026-12-01T10:00:00.000Z',
}

describe('媒体库', () => {
  beforeEach(() => {
    api.getUploads.mockReset().mockResolvedValue({
      code: 0,
      data: { page_data: [item], total: 1, page_num: 1, page_size: 12 },
    })
    api.deleteUploads.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn() }
  })

  it('挂载后拉取第一页并渲染文件', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    expect(api.getUploads).toHaveBeenCalledWith(expect.objectContaining({
      page_num: 1,
      page_size: 12,
    }))
    expect(wrapper.vm.total).toBe(1)
  })

  it('删除当前页最后一条时回退到上一页', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    wrapper.vm.page = 2

    await wrapper.vm.handleDelete(1)

    expect(api.deleteUploads).toHaveBeenCalledWith([1])
    expect(wrapper.vm.page).toBe(1)
    expect(window.$message.success).toHaveBeenCalledWith('已删除')
  })

  it('文件大小按 B / KB / MB 展示', () => {
    const wrapper = mountPage()
    expect(wrapper.vm.sizeText(512)).toBe('512 B')
    expect(wrapper.vm.sizeText(2048)).toBe('2 KB')
    expect(wrapper.vm.sizeText(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})
