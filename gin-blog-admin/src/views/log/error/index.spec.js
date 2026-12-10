import { mount } from '@vue/test-utils'
import { NDatePicker } from 'naive-ui'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import CrudTable from '@/components/crud/CrudTable.vue'
import ErrorLogPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getErrorLogs: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    deleteErrorLogs: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountPage() {
  return mount(ErrorLogPage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

describe('前端错误日志', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getErrorLogs.mockReset().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    api.deleteErrorLogs.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
  })

  it('挂载后拉取列表', async () => {
    mountPage()
    await vi.waitFor(() => expect(api.getErrorLogs).toHaveBeenCalled())
  })

  // 最近出现日期区间: 查询栏有起止两个日期框, 改日期后列表接口收到参数
  it('最近出现日期区间传给列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getErrorLogs).toHaveBeenCalled())
    expect(wrapper.findAllComponents(NDatePicker)).toHaveLength(2)
    expect(wrapper.vm.queryItems.date_from).toBeNull()

    wrapper.vm.queryItems.date_from = '2026-03-01'
    wrapper.vm.queryItems.date_to = '2026-03-10'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getErrorLogs).toHaveBeenLastCalledWith(expect.objectContaining({
      date_from: '2026-03-01',
      date_to: '2026-03-10',
    })))
  })
})
