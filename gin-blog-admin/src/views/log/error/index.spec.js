import { mount } from '@vue/test-utils'
import { NDatePicker } from 'naive-ui'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import CrudTable from '@/components/crud/CrudTable.vue'
import ErrorLogPage from './index.vue'

// 导出会动态 import exceljs: 换成轻量实现, 把表头和行记下来供断言
const exported = vi.hoisted(() => ({ rows: [] }))
vi.mock('exceljs', () => ({
  default: {
    Workbook: class {
      constructor() {
        this.xlsx = { writeBuffer: async () => new ArrayBuffer(8) }
      }

      addWorksheet() {
        return {
          addRows(rows) {
            exported.rows = rows
          },
        }
      }
    },
  },
}))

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
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    exported.rows = []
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

describe('错误日志导出', () => {
  const pageRows = (start, count) => Array.from({ length: count }, (_, i) => ({ id: start + i }))
  const err = {
    id: 9,
    source: 'front',
    message: 'TypeError: x is undefined',
    stack: 'at foo (app.js:1)\nat bar (app.js:2)',
    url: '/article/1',
    count: 3,
    user_id: 0,
    ip_address: '10.0.0.1',
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-02T00:00:00Z',
  }

  it('按 100 条一页取完全部筛选结果', async () => {
    api.getErrorLogs.mockImplementation(async ({ page_num }) => ({
      code: 0,
      data: {
        page_data: page_num === 1 ? pageRows(1, 100) : pageRows(101, 8),
        total: 108,
      },
    }))
    const wrapper = mountPage()

    const rows = await wrapper.vm.fetchAllForExport()

    expect(rows).toHaveLength(108)
    expect(rows[107].id).toBe(108)
    expect(api.getErrorLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2, page_size: 100 }))
  })

  // 调用栈太长不导出; 来源和游客要变成文字, 时间按本地格式
  it('台账列可读且不含调用栈 / 操作列', async () => {
    api.getErrorLogs.mockResolvedValue({ code: 0, data: { page_data: [err], total: 1 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getErrorLogs).toHaveBeenCalled())

    await wrapper.findAll('button').find(b => b.text() === '导出').trigger('click')
    await vi.waitFor(() => expect(exported.rows.length).toBeGreaterThan(0))

    const [header, row] = exported.rows
    expect(header).not.toContain('调用栈')
    expect(header).not.toContain('操作')
    expect(row[header.indexOf('来源')]).toBe('前台')
    expect(row[header.indexOf('用户')]).toBe('游客')
    expect(row[header.indexOf('首次出现')]).toContain('2026')
    expect(row[header.indexOf('首次出现')]).not.toContain('T')
  })
})
