import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import TagPage from './index.vue'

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
    getTags: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    saveOrUpdateTag: vi.fn().mockResolvedValue({ code: 0 }),
    deleteTag: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountPage() {
  return mount(TagPage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

const tag = { id: 4, name: 'Go', article_count: 3, created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-02T00:00:00Z' }

describe('标签管理', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getTags.mockReset().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    api.saveOrUpdateTag.mockReset().mockResolvedValue({ code: 0 })
    api.deleteTag.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    window.$dialog = { confirm: ({ confirm }) => confirm() }
    exported.rows = []
  })

  it('新增走空表单, 保存调新增接口', async () => {
    const wrapper = mountPage()
    wrapper.vm.handleAdd()
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.modalForm).toEqual({})

    wrapper.vm.modalForm.name = 'Vue'
    await wrapper.vm.handleSave()

    expect(api.saveOrUpdateTag).toHaveBeenCalledWith({ name: 'Vue' })
    expect(window.$message.success).toHaveBeenCalledWith('新增成功')
  })

  it('编辑带上原行数据, 删除文案说的是标签', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')

    actions.render(tag)[0].props.onClick()
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.modalForm).toMatchObject({ id: 4, name: 'Go' })

    const confirm = actions.render(tag)[1].children.default()
    expect(confirm.children[0].children).toBe('确定删除该标签吗?')
    // 回收站里的文章会被去掉这个标签, 删除前要说清楚
    expect(confirm.children[1].children).toContain('去掉这个标签')
  })

  it('行内删除直接调接口', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')

    actions.render(tag)[1].props.onPositiveClick()
    await vi.waitFor(() => expect(api.deleteTag).toHaveBeenCalled())

    expect(api.deleteTag).toHaveBeenCalledWith(JSON.stringify([4]))
  })

  it('批量删除为空时只提示不发请求', async () => {
    const wrapper = mountPage()

    await wrapper.vm.handleDelete([])

    expect(api.deleteTag).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalled()
  })

  it('保存失败不提示成功', async () => {
    api.saveOrUpdateTag.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    wrapper.vm.handleAdd()
    await wrapper.vm.$nextTick()

    await wrapper.vm.handleSave()

    expect(window.$message.success).not.toHaveBeenCalled()
    expect(wrapper.vm.modalLoading).toBe(false)
  })

  it('点击表头排序时把白名单字段和方向带给后端', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getTags).toHaveBeenCalled())

    api.getTags.mockClear()
    await wrapper.vm.handleSorterChange({ columnKey: 'article_count', order: 'ascend' })
    await vi.waitFor(() => expect(api.getTags).toHaveBeenCalledWith(expect.objectContaining({
      order: 'asc',
      order_by: 'article_count',
    })))

    // 取消排序回到默认顺序, 不再带排序参数
    await wrapper.vm.handleSorterChange({ columnKey: 'article_count', order: false })
    await vi.waitFor(() => expect(api.getTags).toHaveBeenCalledWith(expect.not.objectContaining({
      order_by: 'article_count',
    })))
  })
})

describe('标签导出', () => {
  const pageRows = (start, count) => Array.from({ length: count }, (_, i) => ({ id: start + i }))

  it('按 100 条一页取完全部筛选结果', async () => {
    api.getTags.mockImplementation(async ({ page_num }) => ({
      code: 0,
      data: {
        page_data: page_num === 1 ? pageRows(1, 100) : pageRows(101, 15),
        total: 115,
      },
    }))
    const wrapper = mountPage()

    const rows = await wrapper.vm.fetchAllForExport()

    expect(rows).toHaveLength(115)
    expect(rows[114].id).toBe(115)
    expect(api.getTags).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2, page_size: 100 }))
  })

  it('日期导成可读文本, 不含操作列', async () => {
    api.getTags.mockResolvedValue({ code: 0, data: { page_data: [tag], total: 1 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getTags).toHaveBeenCalled())

    await wrapper.findAll('button').find(b => b.text() === '导出').trigger('click')
    await vi.waitFor(() => expect(exported.rows.length).toBeGreaterThan(0))

    const [header, row] = exported.rows
    expect(header).not.toContain('操作')
    expect(row[header.indexOf('标签名')]).toBe('Go')
    expect(row[header.indexOf('创建日期')]).toContain('2026')
    expect(row[header.indexOf('创建日期')]).not.toContain('T')
  })
})
