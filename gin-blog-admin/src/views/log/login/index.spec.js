import { mount } from '@vue/test-utils'
import { NDatePicker } from 'naive-ui'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import CrudTable from '@/components/crud/CrudTable.vue'
import LoginLogPage from './index.vue'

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
    getLoginLogs: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    deleteLoginLogs: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountPage() {
  return mount(LoginLogPage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

const success = { id: 1, user_id: 1, username: 'admin', nickname: '管理员', ip_address: '127.0.0.1', ip_source: '内网IP', status: 1, message: '', created_at: '2026-09-01T10:00:00Z' }
const failed = { id: 2, user_id: 0, username: 'root', nickname: '', ip_address: '1.2.3.4', ip_source: '美国', status: 2, message: '用户名或密码错误', created_at: '2026-09-01T03:00:00Z' }

describe('登录日志', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getLoginLogs.mockReset().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    api.deleteLoginLogs.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    exported.rows = []
  })

  it('挂载后拉取列表', async () => {
    mountPage()
    await vi.waitFor(() => expect(api.getLoginLogs).toHaveBeenCalled())
  })

  it('状态列区分成功与失败', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.key === 'status')

    expect(column.render(success).props.type).toBe('success')
    expect(column.render(success).children.default()).toBe('成功')
    expect(column.render(failed).props.type).toBe('error')
    expect(column.render(failed).children.default()).toBe('失败')
  })

  // 登录失败时拿不到昵称(用户可能都不存在), 失败原因在成功时也是空的
  it('昵称与失败原因为空时显示占位符', () => {
    const wrapper = mountPage()
    const nickname = wrapper.vm.columns.find(e => e.key === 'nickname')
    const message = wrapper.vm.columns.find(e => e.key === 'message')

    expect(nickname.render(success).children).toBe('管理员')
    expect(nickname.render(failed).children).toBe('-')
    expect(message.render(failed).children).toBe('用户名或密码错误')
    expect(message.render(success).children).toBe('-')
  })

  it('登录时间精确到秒', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.key === 'created_at')

    expect(column.render(success).children.default()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  })

  it('行内删除不弹二次确认, 直接调接口', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')

    actions.render(failed).props.onPositiveClick()
    await vi.waitFor(() => expect(api.deleteLoginLogs).toHaveBeenCalled())

    expect(api.deleteLoginLogs).toHaveBeenCalledWith(JSON.stringify([2]))
  })

  it('批量删除为空时只提示不发请求', async () => {
    const wrapper = mountPage()

    await wrapper.vm.handleDelete([])

    expect(api.deleteLoginLogs).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalled()
  })

  // 登录日期区间: 起止写进请求参数
  it('登录日期区间传给列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getLoginLogs).toHaveBeenCalled())
    // 查询栏里真的渲染出起止两个日期框, 不是只有字段没有入口
    expect(wrapper.findAllComponents(NDatePicker)).toHaveLength(2)
    expect(wrapper.vm.queryItems.date_from).toBeNull()

    wrapper.vm.queryItems.date_from = '2026-03-01'
    wrapper.vm.queryItems.date_to = '2026-03-10'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getLoginLogs).toHaveBeenLastCalledWith(expect.objectContaining({
      date_from: '2026-03-01',
      date_to: '2026-03-10',
    })))
  })
})

describe('登录日志导出', () => {
  const pageRows = (start, count) => Array.from({ length: count }, (_, i) => ({ id: start + i }))

  // 表格每页 10 条, 导出必须把筛选结果全取回来
  it('按 100 条一页取完全部筛选结果', async () => {
    api.getLoginLogs.mockImplementation(async ({ page_num }) => ({
      code: 0,
      data: {
        page_data: page_num === 1 ? pageRows(1, 100) : pageRows(101, 30),
        total: 130,
      },
    }))
    const wrapper = mountPage()

    const rows = await wrapper.vm.fetchAllForExport()

    expect(rows).toHaveLength(130)
    expect(rows[129].id).toBe(130)
    expect(api.getLoginLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2, page_size: 100 }))
  })

  // 导出的台账要是文字: 状态不能是 1/2, 时间要按本地格式, 操作列不导出
  it('状态与时间是文字, 不含操作列', async () => {
    api.getLoginLogs.mockResolvedValue({
      code: 0,
      data: { page_data: [success, failed], total: 2 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getLoginLogs).toHaveBeenCalled())

    await wrapper.findAll('button').find(b => b.text() === '导出').trigger('click')
    await vi.waitFor(() => expect(exported.rows.length).toBeGreaterThan(0))

    const [header, first, second] = exported.rows
    expect(header).not.toContain('操作')
    expect(first[header.indexOf('状态')]).toBe('成功')
    expect(second[header.indexOf('状态')]).toBe('失败')
    // 时间是格式化后的字符串, 不是原始的 ISO
    expect(first[header.indexOf('登录时间')]).toContain('2026')
    expect(first[header.indexOf('登录时间')]).not.toContain('T')
  })
})
