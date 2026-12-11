import { mount } from '@vue/test-utils'
import { NDataTable } from 'naive-ui'
import { describe, expect, it, vi } from 'vitest'
import CrudTable from './CrudTable.vue'

// 导出要动态 import exceljs, 测试里换成轻量实现, 只关心会不会生成两份文件
// 以及导出的行: addRows 收到的内容记下来, 用来断言导出范围与列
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

const columns = [{ title: '标题', key: 'title' }]

function makeGetData() {
  return vi.fn().mockResolvedValue({
    code: 0,
    data: { page_data: [{ id: 1, title: 'a' }], total: 30 },
  })
}

function mountTable(getData) {
  return mount(CrudTable, {
    props: { columns, getData },
    global: { stubs: { NButton: true, NSpace: true } },
  })
}

describe('crudTable', () => {
  it('翻页只发一次请求', async () => {
    // 回归 A6: naive-ui 的 mergedOnUpdatePage 会先调 pagination.onChange
    // 再触发 onUpdate:page, 两处都发请求的话每页会请求两次
    const getData = makeGetData()
    const wrapper = mountTable(getData)
    await wrapper.vm.handleQuery()
    expect(getData).toHaveBeenCalledTimes(1)

    const table = wrapper.findComponent(NDataTable)
    table.vm.$emit('update:page', 2)
    await wrapper.vm.$nextTick()

    expect(getData).toHaveBeenCalledTimes(2)
    expect(getData.mock.calls[1][0]).toMatchObject({ page_num: 2, page_size: 10 })
  })

  // 中文输入法组词时按回车是在选词, 不能顺手把表格刷一遍
  it('中文输入法组词回车不触发搜索', async () => {
    const getData = makeGetData()
    const wrapper = mountTable(getData)
    await wrapper.vm.handleQuery()
    expect(getData).toHaveBeenCalledTimes(1)

    wrapper.vm.handleSearch({ isComposing: true })
    wrapper.vm.handleSearch({ keyCode: 229 })
    await wrapper.vm.$nextTick()
    expect(getData).toHaveBeenCalledTimes(1)

    wrapper.vm.handleSearch({})
    await wrapper.vm.$nextTick()
    expect(getData).toHaveBeenCalledTimes(2)
  })

  it('pagination 上不再挂 onChange', async () => {
    // onChange 和 @update:page 同时存在就是双请求的根源
    const wrapper = mountTable(makeGetData())
    const table = wrapper.findComponent(NDataTable)
    expect(table.props('pagination').onChange).toBeUndefined()
  })

  it('请求失败时清空数据并归零总数', async () => {
    const getData = vi.fn().mockRejectedValue(new Error('boom'))
    const wrapper = mountTable(getData)
    await wrapper.vm.handleQuery()
    expect(wrapper.vm.tableData).toEqual([])
    expect(wrapper.vm.pagination.itemCount).toBe(0)
    // 不能只剩一个「共 0 条」的空表格, 要给错误条和重试入口
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('数据加载失败')

    getData.mockResolvedValue({ code: 0, data: { page_data: [{ id: 1, title: 'a' }], total: 1 } })
    await wrapper.vm.handleQuery()
    expect(wrapper.vm.loadError).toBe(false)
    expect(wrapper.vm.tableData).toHaveLength(1)
  })

  // 重试时先清 loadError 会立刻切回空表格 + 「共 0 条」, 看起来像数据没了
  it('重试过程中保持错误条, 不闪空表格', async () => {
    const getData = vi.fn().mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountTable(getData)
    await wrapper.vm.handleQuery()
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.findComponent(NDataTable).exists()).toBe(false)

    let resolveRetry
    getData.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    const pending = wrapper.vm.handleQuery()
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.loading).toBe(true)
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.findComponent(NDataTable).exists()).toBe(false)
    expect(wrapper.text()).toContain('数据加载失败')
    expect(wrapper.text()).not.toContain('暂无数据')

    resolveRetry({ code: 0, data: { page_data: [{ id: 1, title: 'a' }], total: 1 } })
    await pending

    expect(wrapper.vm.loadError).toBe(false)
    expect(wrapper.findComponent(NDataTable).exists()).toBe(true)
  })

  // 回归: 所有表格都写死 1200px, 分类管理这类窄表在平板上被撑出横向滚动条
  it('表格宽度按列宽合计: 窄表自适应, 列多才横向滚动', () => {
    const narrow = mount(CrudTable, {
      props: {
        columns: [{ title: '名称', key: 'name', width: 100 }, { title: '数量', key: 'count', width: 60 }],
        getData: makeGetData(),
      },
      global: { stubs: { NButton: true, NSpace: true } },
    })
    expect(narrow.vm.tableScrollX).toBeUndefined()

    const wide = mount(CrudTable, {
      props: {
        columns: Array.from({ length: 10 }, (_, i) => ({ title: `列${i}`, key: `k${i}`, width: 120 })),
        getData: makeGetData(),
      },
      global: { stubs: { NButton: true, NSpace: true } },
    })
    expect(wide.vm.tableScrollX).toBe(1200)
  })

  // 全局拦截器已经弹过错误提示, 表格再弹一次就是两条一样的 toast
  it('请求失败时只保留常驻错误条, 不重复弹 toast', async () => {
    const error = vi.fn()
    window.$message = { error }
    const wrapper = mountTable(vi.fn().mockRejectedValue(new Error('boom')))

    await wrapper.vm.handleQuery()

    expect(error).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('数据加载失败')
  })

  // 曾经的 bug: data 为 null 时 `data?.total ?? data.length` 抛 TypeError,
  // 又被空 catch 吞掉, 表现是「点了搜索什么都没发生」
  it('接口返回 data 为 null 时当成空列表, 并给出提示', async () => {
    const error = vi.fn()
    window.$message = { error }
    const getData = vi.fn().mockResolvedValue({ code: 0, data: null })
    const wrapper = mountTable(getData)

    await wrapper.vm.handleQuery()

    expect(wrapper.vm.tableData).toEqual([])
    expect(wrapper.vm.pagination.itemCount).toBe(0)
    expect(error).not.toHaveBeenCalled()
  })

  it('返回的 data 直接是数组时也能用', async () => {
    const getData = vi.fn().mockResolvedValue({ code: 0, data: [{ id: 1 }, { id: 2 }] })
    const wrapper = mountTable(getData)

    await wrapper.vm.handleQuery()

    expect(wrapper.vm.tableData).toHaveLength(2)
    expect(wrapper.vm.pagination.itemCount).toBe(2)
  })

  it('快速切换条件时, 慢回来的旧请求不会覆盖表格', async () => {
    let resolveOld
    const getData = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
      .mockResolvedValueOnce({ code: 0, data: { page_data: [{ id: 2, title: '新' }], total: 1 } })
    const wrapper = mountTable(getData)

    const old = wrapper.vm.handleQuery()
    await wrapper.vm.handleQuery()
    expect(wrapper.vm.tableData.map(r => r.id)).toEqual([2])

    resolveOld({ code: 0, data: { page_data: [{ id: 1, title: '旧' }], total: 30 } })
    await old
    expect(wrapper.vm.tableData.map(r => r.id)).toEqual([2])
    expect(wrapper.vm.pagination.itemCount).toBe(1)
    expect(wrapper.vm.loading).toBe(false)
  })

  // 删掉当前页最后一条后不再停在空页: 自动退一页
  it('当前页为空但总数不为 0 时退回上一页', async () => {
    const getData = vi.fn()
      .mockResolvedValueOnce({ code: 0, data: { page_data: [], total: 11 } })
      .mockResolvedValueOnce({ code: 0, data: { page_data: [{ id: 1, title: 'a' }], total: 11 } })
    const wrapper = mountTable(getData)

    wrapper.vm.pagination.page = 2
    await wrapper.vm.handleQuery()

    expect(getData).toHaveBeenCalledTimes(2)
    expect(getData.mock.calls[1][0]).toMatchObject({ page_num: 1 })
    expect(wrapper.vm.pagination.page).toBe(1)
    expect(wrapper.vm.tableData).toHaveLength(1)
  })

  // 筛选后确实没有数据时不能乱翻页
  it('总数也是 0 时停在当前页', async () => {
    const getData = vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountTable(getData)

    wrapper.vm.pagination.page = 3
    await wrapper.vm.handleQuery()

    expect(getData).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.pagination.page).toBe(3)
  })

  it('导出在途时重复点击只生成一份文件', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const wrapper = mountTable(makeGetData())
    await wrapper.vm.handleQuery()

    const first = wrapper.vm.handleExport()
    const second = wrapper.vm.handleExport()
    await Promise.all([first, second])

    expect(click).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.exporting).toBe(false)
    click.mockRestore()
  })

  // 回归: 分页表格只导当前页(10 条), 后面的数据静默漏掉; 操作列还被导成一列空值
  it('传了 exportAll 时导出全部结果, 并跳过没有数据的列', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const allRows = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, title: `分类${i + 1}` }))
    const wrapper = mount(CrudTable, {
      props: {
        columns: [
          { type: 'selection', width: 15 },
          { title: '名称', key: 'title', width: 100 },
          { title: '操作', key: 'actions', width: 80, hideInExcel: true },
        ],
        getData: makeGetData(),
        exportAll: vi.fn().mockResolvedValue(allRows),
      },
      global: { stubs: { NButton: true, NSpace: true } },
    })

    await wrapper.vm.handleExport()

    expect(exported.rows[0]).toEqual(['名称'])
    expect(exported.rows).toHaveLength(13)
    expect(exported.rows[12]).toEqual(['分类12'])
    click.mockRestore()
  })

  // 各页都叫「数据报表.xlsx」时, 连续导出几个列表会分不清哪个文件
  it('导出文件名用页面传入的名字', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
    let download = ''
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      download = this.download
    })
    const wrapper = mount(CrudTable, {
      props: {
        columns,
        getData: makeGetData(),
        exportAll: vi.fn().mockResolvedValue([{ id: 1, title: 'a' }]),
        exportName: '评论',
      },
      global: { stubs: { NButton: true, NSpace: true } },
    })

    await wrapper.vm.handleExport()

    expect(download).toBe('评论.xlsx')
    click.mockRestore()
  })

  // 回归: 临时链接没挂进文档 (Firefox 不下载) 且 click 后立即释放 blob 地址,
  // 慢一点的浏览器会拿到已经释放的地址, 导出直接失败
  it('导出链接先挂进文档再点击, 等浏览器拿到文件后才释放地址', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
    let attachedAtClick = false
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      attachedAtClick = document.body.contains(this)
    })
    const wrapper = mountTable(makeGetData())
    await wrapper.vm.handleQuery()

    await wrapper.vm.handleExport()

    expect(click).toHaveBeenCalledTimes(1)
    expect(attachedAtClick).toBe(true)
    // 点击时不能已经释放
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock'))
    // 临时链接用完要摘掉, 不留一串看不见的 <a>
    expect(document.querySelectorAll('a[download]')).toHaveLength(0)
    click.mockRestore()
  })
})

// 增删改后的刷新默认留在当前页, 只有新增会回第 1 页
describe('crudTable 刷新后的分页位置', () => {
  it('refresh(false) 拿当前页重新请求', async () => {
    const getData = makeGetData()
    const wrapper = mountTable(getData)
    wrapper.vm.pagination.page = 3

    await wrapper.vm.refresh()

    expect(getData).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 3 }))
    expect(wrapper.vm.pagination.page).toBe(3)
  })

  it('refresh(true) 回第 1 页', async () => {
    const getData = makeGetData()
    const wrapper = mountTable(getData)
    wrapper.vm.pagination.page = 3

    await wrapper.vm.refresh(true)

    expect(getData).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 1 }))
    expect(wrapper.vm.pagination.page).toBe(1)
  })
})
