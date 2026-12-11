import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { defineComponent, h, ref } from 'vue'

import api from '@/api'
import CrudTable from '@/components/crud/CrudTable.vue'
import CommentPage from './index.vue'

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
    getComments: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    deleteComments: vi.fn().mockResolvedValue({ code: 0 }),
    updateCommentReview: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
// route 必须是响应式的: 页面会监听 route.query.tab 同步筛选
const routeRef = vi.hoisted(() => ({ current: null }))
vi.mock('vue-router', async (importOriginal) => {
  const { reactive } = await import('vue')
  routeRef.current = reactive({ path: '/message/comment', query: {} })
  return {
    ...await importOriginal(),
    useRoute: () => routeRef.current,
    useRouter: () => routerMock,
  }
})

function mountPage() {
  return mount(CommentPage, {
    global: {
      stubs: {
        CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
        // 所属文章那一格用 RouterLink: 不挂真实路由时它取不到 router 实例
        RouterLink: { props: ['to'], template: '<a><slot /></a>' },
      },
    },
  })
}

describe('评论管理', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    delete routeRef.current.query.tab
    api.getComments.mockReset().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    api.updateCommentReview.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    exported.rows = []
  })

  // naive-ui 2.45.3 的 NTabPane 用 tab prop 渲染不出文字, 标签栏只剩 0 宽的
  // 可点击区域; 页面改用 #tab 插槽后这里要有真实文字
  it('状态标签显示全部 / 通过 / 审核中', () => {
    const wrapper = mountPage()
    const labels = wrapper.findAll('.n-tabs-tab__label').map(e => e.text())

    expect(labels).toEqual(['全部', '通过', '审核中'])
  })

  // 按所属文章标题筛评论: 参数原样传给列表接口
  it('文章标题筛选传给评论列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getComments).toHaveBeenCalled())
    expect(wrapper.vm.queryItems.article_title).toBe('')

    wrapper.vm.queryItems.article_title = '并发'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getComments).toHaveBeenLastCalledWith(expect.objectContaining({
      article_title: '并发',
    })))
  })

  // 批量审核: 通过和撤下都有入口, 撤下走 is_review=false
  it('批量撤下和批量通过都能调用审核接口', async () => {
    const wrapper = mountPage()
    const buttons = wrapper.findAll('button').map(b => b.text())
    expect(buttons).toContain('批量通过')
    expect(buttons).toContain('批量撤下')

    await wrapper.vm.handleUpdateReview([1, 2], false)
    expect(api.updateCommentReview).toHaveBeenCalledWith([1, 2], false)
  })

  // 评论时间区间: 起止写进请求参数
  it('评论日期区间传给列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getComments).toHaveBeenCalled())
    expect(wrapper.vm.queryItems.date_from).toBeNull()

    wrapper.vm.queryItems.date_from = '2026-03-01'
    wrapper.vm.queryItems.date_to = '2026-03-10'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getComments).toHaveBeenLastCalledWith(expect.objectContaining({
      date_from: '2026-03-01',
      date_to: '2026-03-10',
    })))
  })

  // 回归 A16: 「评论类型」和「来源」渲染的是同一个 type 字段, 前者 key 还是空串
  it('评论类型只有一列', () => {
    const wrapper = mountPage()
    const titles = wrapper.vm.columns.map(e => e.title)

    expect(titles.filter(t => t === '评论类型' || t === '来源')).toEqual(['来源'])
    expect(wrapper.vm.columns.every(e => e.key !== '')).toBe(true)
  })

  // 回归 A16: commentTypeMap[row.type].tag 没守卫, 后端多一种类型前端整页就崩
  it('未知的评论类型不会抛异常', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.key === 'type')

    expect(() => column.render({ type: 99 })).not.toThrow()
    expect(column.render({ type: 1 }).children.default()).toBe('文章')
  })

  // 回归 A16: 导出按 item[key] 取值, 老的 reply_nick_name 字段后端已经没有了
  it('回复对象列的 key 指向真实字段', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.title === '回复对象')

    expect(column.key).toBe('reply_user')
  })

  it('审核通过后刷新列表, 并留在当前页', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ refresh, handleSearch: vi.fn(), selections: [], tableData: [] })
        return () => h('div')
      },
    })
    const wrapper = mount(CommentPage, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    await wrapper.vm.handleUpdateReview([1], true)

    expect(api.updateCommentReview).toHaveBeenCalledWith([1], true)
    expect(window.$message.success).toHaveBeenCalledWith('审核成功')
    // 留在当前页, 不是回第 1 页
    expect(refresh).toHaveBeenCalledWith(false)
  })

  it('审核失败时不提示成功也不刷新列表', async () => {
    api.updateCommentReview.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    api.getComments.mockClear()

    await wrapper.vm.handleUpdateReview([1], true)

    expect(window.$message.success).not.toHaveBeenCalled()
    expect(api.getComments).not.toHaveBeenCalled()
  })

  // 连点「通过」不能发两次请求
  it('审核请求在途时重复点击只发一次', async () => {
    let resolveReview
    api.updateCommentReview.mockReturnValue(new Promise((resolve) => {
      resolveReview = resolve
    }))
    const wrapper = mountPage()

    const first = wrapper.vm.handleUpdateReview([1], true)
    const second = wrapper.vm.handleUpdateReview([1], true)
    expect(api.updateCommentReview).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.reviewing.has(1)).toBe(true)

    resolveReview({ code: 0 })
    await first
    await second
    expect(wrapper.vm.reviewing.has(1)).toBe(false)
  })

  it('所属列: 文章评论显示标题并能跳到写作页, 说说 / 友链评论不挂文章', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.title === '所属')

    // 用 RouterLink 而不是 <a onClick>: 没有 href 的 a 键盘聚焦不到, 也没法中键新开
    const vnode = column.render({ type: 1, topic_id: 7, article: { id: 7, title: 'Gin 中间件' } })
    expect(vnode.type.name).toBe('RouterLink')
    expect(vnode.props.to).toBe('/article/write/7')
    expect(vnode.children.default()).toBe('Gin 中间件')

    expect(column.render({ type: 1, topic_id: 9, article: null }).children).toBe('文章已删除')
    expect(column.render({ type: 3, topic_id: 2 }).children).toBe('说说 #2')
    expect(column.render({ type: 2, topic_id: 0 }).children).toBe('友链页')
    // 导出成文字, 不是 [object Object]
    expect(column.exportValue({ type: 1, article: { id: 7, title: 'Gin 中间件' } })).toBe('Gin 中间件')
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
      components: { CommentPage },
      setup() {
        const show = ref(true)
        return { show }
      },
      template: '<KeepAlive><CommentPage v-if="show" /></KeepAlive>',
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

  // 仪表盘的「待审核评论」数字是按 is_review=false 统计的, 点进来要落在「审核中」
  // 标签上, 否则显示的是「全部」, 和刚看到的数字对不上
  it('从仪表盘待审核入口进来直接落在审核中', () => {
    routeRef.current.query.tab = 'not_review'
    const wrapper = mountPage()

    expect(wrapper.vm.extraParams.is_review).toBe(false)
  })

  // 页面实例按 route.name 复用后, 同页 query 变化不会重挂载;
  // 浏览器前进/后退时要能同步筛选
  it('地址栏 tab 变化时同步筛选 (前进 / 后退)', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.currentTab).toBe('all'))

    routeRef.current.query.tab = 'not_review'
    await vi.waitFor(() => expect(wrapper.vm.currentTab).toBe('not_review'))
    expect(wrapper.vm.extraParams.is_review).toBe(false)

    routeRef.current.query.tab = 'has_review'
    await vi.waitFor(() => expect(wrapper.vm.currentTab).toBe('has_review'))
    expect(wrapper.vm.extraParams.is_review).toBe(true)
  })

  // 用户手动换筛选要写回地址: keep-alive 重新激活 / 点回标签时按最后选择的
  // 筛选恢复, 而不是进来时的 ?tab=
  it('手动切换筛选把 tab 写回地址', () => {
    const wrapper = mountPage()
    routerMock.replace.mockClear()

    wrapper.vm.handleTabChange('has_review')
    expect(routerMock.replace).toHaveBeenCalledWith({ path: '/message/comment', query: { tab: 'has_review' } })

    routerMock.replace.mockClear()
    wrapper.vm.handleTabChange('all')
    expect(routerMock.replace).toHaveBeenCalledWith({ path: '/message/comment', query: {} })
  })

  // keep-alive 会保留上次看的标签页: 已经缓存过本页时再从仪表盘点进来,
  // 只在 activated 里刷新列表不够, 要按地址里的 tab 切过去
  it('缓存的页面从仪表盘带 tab 再进来时切到审核中', async () => {
    const handleSearch = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ handleSearch, refresh: vi.fn(), selections: [], tableData: [] })
        return () => h('div')
      },
    })
    const Host = defineComponent({
      components: { CommentPage },
      setup() {
        const show = ref(true)
        return { show }
      },
      template: '<KeepAlive><CommentPage v-if="show" /></KeepAlive>',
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
    expect(wrapper.findComponent(CommentPage).vm.extraParams.is_review).toBe(null)

    routeRef.current.query.tab = 'not_review'
    wrapper.vm.show = false
    await wrapper.vm.$nextTick()
    wrapper.vm.show = true
    await vi.waitFor(() => expect(handleSearch).toHaveBeenCalledTimes(2))

    expect(wrapper.findComponent(CommentPage).vm.extraParams.is_review).toBe(false)
    const active = wrapper.findAll('.n-tabs-tab').find(e => e.classes().includes('n-tabs-tab--active'))
    expect(active?.text()).toContain('审核中')
    wrapper.unmount()
  })
})

describe('评论导出', () => {
  const pageRows = (start, count) => Array.from({ length: count }, (_, i) => ({ id: start + i }))

  // 表格每页 10 条, 导出必须把筛选结果全取回来, 不能只导当前页
  it('按 100 条一页取完全部筛选结果', async () => {
    api.getComments.mockImplementation(async ({ page_num }) => ({
      code: 0,
      data: {
        page_data: page_num === 1 ? pageRows(1, 100) : pageRows(101, 50),
        total: 150,
      },
    }))
    const wrapper = mountPage()

    const rows = await wrapper.vm.fetchAllForExport()

    expect(rows).toHaveLength(150)
    expect(rows[149].id).toBe(150)
    expect(api.getComments).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2, page_size: 100 }))
  })

  // 导出的列要是给人看的文本: 评论人在 user.info 里, 内容要还原实体, 状态不能是 true/false
  it('台账列是还原后的可读文本, 不含头像和操作列', async () => {
    api.getComments.mockResolvedValue({
      code: 0,
      data: {
        page_data: [{
          id: 7,
          type: 1,
          article: { id: 3, title: '并发那点事' },
          user: { info: { nickname: '小明' } },
          reply_user: { info: { nickname: '小红' } },
          content: '&lt;b&gt;写得不错&lt;/b&gt;',
          created_at: '2026-12-11T10:00:00+08:00',
          is_review: false,
        }],
        total: 1,
      },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getComments).toHaveBeenCalled())

    await wrapper.findAll('button').find(b => b.text() === '导出').trigger('click')
    await vi.waitFor(() => expect(exported.rows.length).toBeGreaterThan(0))

    const [header, row] = exported.rows
    expect(header).not.toContain('头像')
    expect(header).not.toContain('操作')
    expect(row[header.indexOf('评论人')]).toBe('小明')
    expect(row[header.indexOf('回复对象')]).toBe('小红')
    expect(row[header.indexOf('所属')]).toBe('并发那点事')
    expect(row[header.indexOf('评论内容')]).toBe('<b>写得不错</b>')
    expect(row[header.indexOf('状态')]).toBe('审核中')
    expect(row[header.indexOf('来源')]).toBe('文章')
  })
})
