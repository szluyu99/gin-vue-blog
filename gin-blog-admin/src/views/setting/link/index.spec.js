import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import LinkPage from './index.vue'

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
    getLinks: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    saveOrUpdateLink: vi.fn().mockResolvedValue({ code: 0 }),
    deleteLinks: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountPage() {
  return mount(LinkPage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

const link = { id: 1, name: 'Gin', address: 'https://gin-gonic.com', intro: 'Go 框架', avatar: 'public/uploaded/a.png' }

describe('友链管理', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    copy.mockClear()
    api.getLinks.mockReset().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    api.saveOrUpdateLink.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    exported.rows = []
  })

  // 本地上传的友链头像存的是相对路径, 不走 convertImgUrl 会裂图
  it('头像列把相对路径转成根相对路径', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.key === 'avatar')

    // 表格头像 40px, 本地头像走缩略图接口
    expect(column.render(link).props.src).toBe('/api/thumb?name=a.png&w=160')
    // 外链原样返回
    expect(column.render({ ...link, avatar: 'https://cdn.test/a.png' }).props.src).toBe('https://cdn.test/a.png')
  })

  it('点击链接地址复制到剪贴板', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.key === 'address')

    const cell = column.render(link)
    // 用 button 而不是没有 href 的 <a>: 后者不可聚焦, 键盘用户点不到复制入口
    expect(cell.type).toBe('button')
    expect(cell.props.type).toBe('button')
    expect(cell.props['aria-label']).toBe('复制链接 Gin')

    cell.props.onClick()

    expect(copy).toHaveBeenCalledWith('https://gin-gonic.com')
    expect(window.$message.info).toHaveBeenCalled()
  })

  it('删除确认文案说的是友链', () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')
    const popconfirm = actions.render(link)[1]

    expect(popconfirm.children.default().children).toBe('确定删除该友链吗?')
  })

  it('编辑带上原有行数据', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')

    actions.render(link)[0].props.onClick()
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.modalForm).toMatchObject({ id: 1, name: 'Gin', address: 'https://gin-gonic.com' })
  })
})

describe('友链导出', () => {
  const pageRows = (start, count) => Array.from({ length: count }, (_, i) => ({ id: start + i }))

  it('按 100 条一页取完全部筛选结果', async () => {
    api.getLinks.mockImplementation(async ({ page_num }) => ({
      code: 0,
      data: {
        page_data: page_num === 1 ? pageRows(1, 100) : pageRows(101, 3),
        total: 103,
      },
    }))
    const wrapper = mountPage()

    const rows = await wrapper.vm.fetchAllForExport()

    expect(rows).toHaveLength(103)
    expect(rows[102].id).toBe(103)
    expect(api.getLinks).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2, page_size: 100 }))
  })

  it('列是可读文本, 不含头像和操作列', async () => {
    api.getLinks.mockResolvedValue({ code: 0, data: { page_data: [{ ...link, created_at: '2026-09-01T00:00:00Z' }], total: 1 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getLinks).toHaveBeenCalled())

    await wrapper.findAll('button').find(b => b.text() === '导出').trigger('click')
    await vi.waitFor(() => expect(exported.rows.length).toBeGreaterThan(0))

    const [header, row] = exported.rows
    expect(header).not.toContain('头像')
    expect(header).not.toContain('操作')
    expect(row[header.indexOf('链接名称')]).toBe('Gin')
    expect(row[header.indexOf('链接地址')]).toBe('https://gin-gonic.com')
    expect(row[header.indexOf('创建日期')]).toContain('2026')
  })
})
