import { mount } from '@vue/test-utils'
import { NDatePicker } from 'naive-ui'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import CrudTable from '@/components/crud/CrudTable.vue'
import OperationLogPage from './index.vue'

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

const { copy } = vi.hoisted(() => ({ copy: vi.fn() }))
vi.mock('@vueuse/core', async importOriginal => ({
  ...await importOriginal(),
  useClipboard: () => ({ copy }),
}))

vi.mock('@/api', () => ({
  default: {
    getOperationLogs: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    deleteOperationLogs: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountPage() {
  return mount(OperationLogPage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

const log = {
  id: 7,
  opt_module: '文章模块',
  opt_type: '新增',
  request_method: 'POST',
  request_param: '{"title":"x"}',
  response_data: '{"code":0}',
  nickname: 'admin',
  ip_address: '10.0.0.1',
  ip_source: '内网IP',
  created_at: '2026-09-01T00:00:00Z',
}

describe('操作日志', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    copy.mockClear()
    api.getOperationLogs.mockReset().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    api.deleteOperationLogs.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    exported.rows = []
  })

  it('复制的是格式化后的 JSON', () => {
    const wrapper = mountPage()

    wrapper.vm.copyFormatCode('{"a":1}')

    expect(copy).toHaveBeenCalledWith('{\n  "a": 1\n}')
    expect(window.$message.success).toHaveBeenCalled()
  })

  // 回归 A4: 以前是 JSON.stringify(JSON.parse(x)), 空串或非 JSON 会抛
  it('请求参数为空串或非 JSON 时复制不抛异常', () => {
    const wrapper = mountPage()

    expect(() => wrapper.vm.copyFormatCode('')).not.toThrow()
    expect(copy).toHaveBeenLastCalledWith('')

    expect(() => wrapper.vm.copyFormatCode('<html>网关拦截</html>')).not.toThrow()
    expect(copy).toHaveBeenLastCalledWith('<html>网关拦截</html>')
  })

  it('请求方式按方法映射标签颜色', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.key === 'request_method')

    expect(column.render(log).props.type).toBe('success')
    expect(column.render({ ...log, request_method: 'GET' }).props.type).toBe('info')
    expect(column.render({ ...log, request_method: 'DELETE' }).props.type).toBe('error')
    // 未知方法退回 info, 不抛异常
    expect(column.render({ ...log, request_method: 'PATCH' }).props.type).toBe('info')
  })

  it('查看带出整行数据, 删除调删除接口', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')

    actions.render(log)[0].props.onClick()
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.modalForm).toMatchObject({ id: 7, request_param: '{"title":"x"}' })

    actions.render(log)[1].props.onPositiveClick()
    await vi.waitFor(() => expect(api.deleteOperationLogs).toHaveBeenCalled())
    expect(api.deleteOperationLogs).toHaveBeenCalledWith(JSON.stringify([7]))
  })

  // 操作日期区间: 起止写进请求参数, 和关键字一起过滤
  it('操作日期区间传给列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getOperationLogs).toHaveBeenCalled())
    // 查询栏里真的渲染出起止两个日期框, 不是只有字段没有入口
    expect(wrapper.findAllComponents(NDatePicker)).toHaveLength(2)
    expect(wrapper.vm.queryItems.date_from).toBeNull()
    expect(wrapper.vm.queryItems.date_to).toBeNull()

    wrapper.vm.queryItems.date_from = '2026-03-01'
    wrapper.vm.queryItems.date_to = '2026-03-10'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getOperationLogs).toHaveBeenLastCalledWith(expect.objectContaining({
      date_from: '2026-03-01',
      date_to: '2026-03-10',
    })))
  })
})

describe('操作日志导出', () => {
  const pageRows = (start, count) => Array.from({ length: count }, (_, i) => ({ id: start + i }))

  it('按 100 条一页取完全部筛选结果', async () => {
    api.getOperationLogs.mockImplementation(async ({ page_num }) => ({
      code: 0,
      data: {
        page_data: page_num === 1 ? pageRows(1, 100) : pageRows(101, 10),
        total: 110,
      },
    }))
    const wrapper = mountPage()

    const rows = await wrapper.vm.fetchAllForExport()

    expect(rows).toHaveLength(110)
    expect(rows[109].id).toBe(110)
    expect(api.getOperationLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2, page_size: 100 }))
  })

  it('时间是格式化字符串, 不含操作列', async () => {
    api.getOperationLogs.mockResolvedValue({ code: 0, data: { page_data: [log], total: 1 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getOperationLogs).toHaveBeenCalled())

    await wrapper.findAll('button').find(b => b.text() === '导出').trigger('click')
    await vi.waitFor(() => expect(exported.rows.length).toBeGreaterThan(0))

    const [header, row] = exported.rows
    expect(header).not.toContain('操作')
    expect(row[header.indexOf('操作人员')]).toBe('admin')
    expect(row[header.indexOf('发布时间')]).toContain('2026')
    expect(row[header.indexOf('发布时间')]).not.toContain('T')
  })
})
