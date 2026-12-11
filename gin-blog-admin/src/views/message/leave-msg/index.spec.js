import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { defineComponent, h, ref } from 'vue'

import api from '@/api'
import CrudTable from '@/components/crud/CrudTable.vue'
import LeaveMsgPage from './index.vue'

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
    getMessages: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    deleteMessages: vi.fn().mockResolvedValue({ code: 0 }),
    updateMessageReview: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
// route 必须是响应式的: 页面会监听 route.query.tab 同步筛选
const routeRef = vi.hoisted(() => ({ current: null }))
vi.mock('vue-router', async (importOriginal) => {
  const { reactive } = await import('vue')
  routeRef.current = reactive({ path: '/message/leave-msg', query: {} })
  return {
    ...await importOriginal(),
    useRoute: () => routeRef.current,
    useRouter: () => routerMock,
  }
})

function mountPage() {
  return mount(LeaveMsgPage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

const msg = { id: 5, nickname: '路人甲', content: '你好', avatar: 'public/uploaded/a.png', ip_address: '10.0.0.1', ip_source: '内网IP', is_review: false }

describe('留言管理', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    delete routeRef.current.query.tab
    api.getMessages.mockReset().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    api.updateMessageReview.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    exported.rows = []
  })

  // naive-ui 2.45.3 用 tab prop 渲染不出标签文字, 页面改用 #tab 插槽
  it('状态标签显示全部 / 通过 / 审核中', () => {
    const wrapper = mountPage()
    const labels = wrapper.findAll('.n-tabs-tab__label').map(e => e.text())

    expect(labels).toEqual(['全部', '通过', '审核中'])
  })

  // 留言内容关键字: 参数原样传给列表接口, 可与昵称叠加
  it('内容关键字筛选传给留言列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getMessages).toHaveBeenCalled())
    expect(wrapper.vm.queryItems.content).toBe('')

    wrapper.vm.queryItems.content = '你好'
    wrapper.vm.queryItems.nickname = '路人'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getMessages).toHaveBeenLastCalledWith(expect.objectContaining({
      content: '你好',
      nickname: '路人',
    })))
  })

  // 批量审核: 通过和撤下都有入口, 撤下走 is_review=false
  it('批量撤下和批量通过都能调用审核接口', async () => {
    const wrapper = mountPage()
    const buttons = wrapper.findAll('button').map(b => b.text())
    expect(buttons).toContain('批量通过')
    expect(buttons).toContain('批量撤下')

    await wrapper.vm.handleUpdateReview([1, 2], false)
    expect(api.updateMessageReview).toHaveBeenCalledWith([1, 2], false)
  })

  // 留言时间区间: 起止写进请求参数
  it('留言日期区间传给列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getMessages).toHaveBeenCalled())
    expect(wrapper.vm.queryItems.date_from).toBeNull()

    wrapper.vm.queryItems.date_from = '2026-03-01'
    wrapper.vm.queryItems.date_to = '2026-03-10'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getMessages).toHaveBeenLastCalledWith(expect.objectContaining({
      date_from: '2026-03-01',
      date_to: '2026-03-10',
    })))
  })

  // 回归: 255 字的留言在 120px 列里撑成十几行, 整个审核列表没法扫
  it('留言内容列和其他文本列一样省略并可悬停查看', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.key === 'content')
    expect(column.ellipsis).toEqual({ tooltip: true })
  })

  it('头像列把相对路径转成根相对路径', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.key === 'avatar')

    // 表格头像 40px, 本地头像走缩略图接口
    expect(column.render(msg).props.src).toBe('/api/thumb?name=a.png&w=160')
  })

  it('没有选中数据时不发请求', async () => {
    const wrapper = mountPage()

    await wrapper.vm.handleUpdateReview([], true)

    expect(api.updateMessageReview).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalled()
  })

  it('审核通过后刷新列表', async () => {
    const wrapper = mountPage()
    api.getMessages.mockClear()

    await wrapper.vm.handleUpdateReview([5], true)

    expect(api.updateMessageReview).toHaveBeenCalledWith([5], true)
    expect(window.$message.success).toHaveBeenCalledWith('审核成功')
    await vi.waitFor(() => expect(api.getMessages).toHaveBeenCalled())
  })

  // 只审核了这几条, 不该把用户送回第 1 页
  it('审核通过后留在当前页', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ refresh, handleSearch: vi.fn(), selections: [], tableData: [] })
        return () => h('div')
      },
    })
    const wrapper = mount(LeaveMsgPage, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    await wrapper.vm.handleUpdateReview([5], true)

    expect(refresh).toHaveBeenCalledWith(false)
  })

  // 连点「通过」不能发两次请求
  it('审核请求在途时重复点击只发一次', async () => {
    let resolveReview
    api.updateMessageReview.mockReturnValue(new Promise((resolve) => {
      resolveReview = resolve
    }))
    const wrapper = mountPage()

    const first = wrapper.vm.handleUpdateReview([5], true)
    const second = wrapper.vm.handleUpdateReview([5], true)
    expect(api.updateMessageReview).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.reviewing.has(5)).toBe(true)

    resolveReview({ code: 0 })
    await first
    await second
    expect(wrapper.vm.reviewing.has(5)).toBe(false)
  })

  // 与评论页 A16 同类: 失败不能提示成功, 也不该刷新列表
  it('审核失败不提示成功也不刷新列表', async () => {
    api.updateMessageReview.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    api.getMessages.mockClear()

    await wrapper.vm.handleUpdateReview([5], true)

    expect(window.$message.success).not.toHaveBeenCalled()
    expect(api.getMessages).not.toHaveBeenCalled()
  })

  it('切换标签页改变查询参数', async () => {
    const wrapper = mountPage()

    wrapper.vm.handleChangeTab('has_review')
    expect(wrapper.vm.extraParams.is_review).toBe(1)

    wrapper.vm.handleChangeTab('not_review')
    expect(wrapper.vm.extraParams.is_review).toBe(0)

    wrapper.vm.handleChangeTab('all')
    expect(wrapper.vm.extraParams.is_review).toBe(null)
  })

  // 用户手动换筛选要写回地址: keep-alive 重新激活 / 点回标签时按最后选择的
  // 筛选恢复, 而不是进来时的 ?tab=
  it('手动切换筛选把 tab 写回地址', () => {
    const wrapper = mountPage()
    routerMock.replace.mockClear()

    wrapper.vm.handleTabChange('not_review')
    expect(routerMock.replace).toHaveBeenCalledWith({ path: '/message/leave-msg', query: { tab: 'not_review' } })

    routerMock.replace.mockClear()
    wrapper.vm.handleTabChange('all')
    expect(routerMock.replace).toHaveBeenCalledWith({ path: '/message/leave-msg', query: {} })
  })

  // keep-alive 页面: 切走再切回来要重新查一次; 首次挂载不能因此请求两遍
  it('从其它页面切回来会重新查列表, 并留在当前页', async () => {
    const handleSearch = vi.fn()
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ handleSearch, refresh, selections: [], tableData: [] })
        return () => h('div')
      },
    })
    const Host = defineComponent({
      components: { LeaveMsgPage },
      setup() {
        const show = ref(true)
        return { show }
      },
      template: '<KeepAlive><LeaveMsgPage v-if="show" /></KeepAlive>',
    })
    const wrapper = mount(Host, {
      global: {
        stubs: {
          CrudTable: CrudTableStub,
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
        },
      },
    })
    await vi.waitFor(() => expect(handleSearch).toHaveBeenCalledTimes(1))
    // 首屏的 activated 不能再来一遍
    await wrapper.vm.$nextTick()
    expect(handleSearch).toHaveBeenCalledTimes(1)

    wrapper.vm.show = false
    await wrapper.vm.$nextTick()
    wrapper.vm.show = true
    // 同一个筛选条件切回来: 刷新当前页, 不回第 1 页
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(refresh).toHaveBeenCalledWith(false)
    expect(handleSearch).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  // 仪表盘的「待审核留言」数字是按 is_review=false 统计的, 点进来要落在「审核中」
  it('从仪表盘待审核入口进来直接落在审核中', () => {
    routeRef.current.query.tab = 'not_review'
    const wrapper = mountPage()

    expect(wrapper.vm.extraParams.is_review).toBe(0)
  })

  // 页面实例按 route.name 复用后, 同页 query 变化不会重挂载;
  // 浏览器前进/后退时要能同步筛选
  it('地址栏 tab 变化时同步筛选 (前进 / 后退)', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.currentTab).toBe('all'))

    routeRef.current.query.tab = 'not_review'
    await vi.waitFor(() => expect(wrapper.vm.currentTab).toBe('not_review'))
    expect(wrapper.vm.extraParams.is_review).toBe(0)

    routeRef.current.query.tab = 'has_review'
    await vi.waitFor(() => expect(wrapper.vm.currentTab).toBe('has_review'))
    expect(wrapper.vm.extraParams.is_review).toBe(1)
  })

  // keep-alive 会保留上次看的标签页: 再从仪表盘点进来要按地址里的 tab 切过去
  it('缓存的页面从仪表盘带 tab 再进来时切到审核中', async () => {
    const handleSearch = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ handleSearch, refresh: vi.fn(), selections: [], tableData: [] })
        return () => h('div')
      },
    })
    const Host = defineComponent({
      components: { LeaveMsgPage },
      setup() {
        const show = ref(true)
        return { show }
      },
      template: '<KeepAlive><LeaveMsgPage v-if="show" /></KeepAlive>',
    })
    const wrapper = mount(Host, {
      global: {
        stubs: {
          CrudTable: CrudTableStub,
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
        },
      },
    })
    await vi.waitFor(() => expect(handleSearch).toHaveBeenCalledTimes(1))
    expect(wrapper.findComponent(LeaveMsgPage).vm.extraParams.is_review).toBe(null)

    routeRef.current.query.tab = 'not_review'
    wrapper.vm.show = false
    await wrapper.vm.$nextTick()
    wrapper.vm.show = true
    await vi.waitFor(() => expect(handleSearch).toHaveBeenCalledTimes(2))

    expect(wrapper.findComponent(LeaveMsgPage).vm.extraParams.is_review).toBe(0)
    const active = wrapper.findAll('.n-tabs-tab').find(e => e.classes().includes('n-tabs-tab--active'))
    expect(active?.text()).toContain('审核中')
    wrapper.unmount()
  })
})

describe('留言导出', () => {
  const pageRows = (start, count) => Array.from({ length: count }, (_, i) => ({ id: start + i }))

  // 和评论一样: 导出取全部筛选结果, 每页请求 100 条
  it('按 100 条一页取完全部筛选结果', async () => {
    api.getMessages.mockImplementation(async ({ page_num }) => ({
      code: 0,
      data: {
        page_data: page_num === 1 ? pageRows(1, 100) : pageRows(101, 20),
        total: 120,
      },
    }))
    const wrapper = mountPage()

    const rows = await wrapper.vm.fetchAllForExport()

    expect(rows).toHaveLength(120)
    expect(rows[119].id).toBe(120)
    expect(api.getMessages).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2, page_size: 100 }))
  })

  it('台账列不含头像和操作, 内容还原实体, 状态是文字', async () => {
    api.getMessages.mockResolvedValue({
      code: 0,
      data: {
        page_data: [{
          id: 5,
          nickname: '路人甲',
          content: '&lt;script&gt;',
          avatar: 'public/uploaded/a.png',
          ip_address: '10.0.0.1',
          ip_source: '内网IP',
          created_at: '2026-12-11T10:00:00+08:00',
          is_review: true,
        }],
        total: 1,
      },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getMessages).toHaveBeenCalled())

    await wrapper.findAll('button').find(b => b.text() === '导出').trigger('click')
    await vi.waitFor(() => expect(exported.rows.length).toBeGreaterThan(0))

    const [header, row] = exported.rows
    expect(header).not.toContain('头像')
    expect(header).not.toContain('操作')
    expect(row[header.indexOf('留言人')]).toBe('路人甲')
    expect(row[header.indexOf('留言内容')]).toBe('<script>')
    expect(row[header.indexOf('状态')]).toBe('通过')
    expect(row[header.indexOf('IP 来源')]).toBe('内网IP')
  })
})
