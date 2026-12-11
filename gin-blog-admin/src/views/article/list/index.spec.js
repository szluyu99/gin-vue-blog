import { mount } from '@vue/test-utils'
import { NDataTable, NSelect, NTag } from 'naive-ui'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { defineComponent, h, nextTick, ref } from 'vue'

import api from '@/api'
import CrudTable from '@/components/crud/CrudTable.vue'
import { useAuthStore } from '@/store'
import { bumpSessionEpoch } from '@/utils/session'
import ArticleList from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getArticles: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    getCategoryOption: vi.fn().mockResolvedValue({ code: 0, data: [] }),
    getTagOption: vi.fn().mockResolvedValue({ code: 0, data: [] }),
    getArticleSeries: vi.fn().mockResolvedValue({ code: 0, data: [] }),
    deleteArticle: vi.fn().mockResolvedValue({ code: 0 }),
    softDeleteArticle: vi.fn().mockResolvedValue({ code: 0 }),
    updateArticleTop: vi.fn().mockResolvedValue({ code: 0 }),
    batchUpdateArticleStatus: vi.fn().mockResolvedValue({ code: 0 }),
    batchUpdateArticleCategory: vi.fn().mockResolvedValue({ code: 0 }),
    batchUpdateArticleSeries: vi.fn().mockResolvedValue({ code: 0, data: 2 }),
    batchUpdateArticleTags: vi.fn().mockResolvedValue({ code: 0 }),
    publishArticlesNow: vi.fn().mockResolvedValue({ code: 0, data: { published: 2, skipped: 0 } }),
  },
}))

// 只替换两个组合式函数: 整个模块换掉会让 src/router 里的 createRouter 变成 undefined。
// route 必须是响应式的: 页面会监听 route.query.tab 同步筛选
const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
const routeRef = vi.hoisted(() => ({ current: null }))
vi.mock('vue-router', async (importOriginal) => {
  const { reactive } = await import('vue')
  routeRef.current = reactive({ path: '/article/list', query: {}, params: {} })
  return {
    ...await importOriginal(),
    useRoute: () => routeRef.current,
    useRouter: () => routerMock,
  }
})

function mountPage() {
  return mount(ArticleList, {
    global: {
      stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } },
    },
  })
}

// 导入生成的草稿没有分类, 后端返回 category: null
const draft = {
  id: 4,
  title: 'e2e-import',
  category: null,
  tags: [],
  status: 3,
  is_delete: 0,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-02T00:00:00Z',
}
const normal = {
  id: 3,
  title: '有分类',
  category: { id: 1, name: '项目' },
  tags: [],
  status: 1,
  is_delete: 0,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-02T00:00:00Z',
}

describe('文章列表', () => {
  // 后台想知道哪篇被读者收藏得多; 后端一次分组查询带回来
  it('列表在点赞量旁边展示收藏量', async () => {
    const wrapper = mountPage()
    await nextTick()
    const keys = wrapper.vm.columns.map(c => c.key)
    expect(wrapper.vm.columns.find(c => c.key === 'favorite_count')?.title).toBe('收藏量')
    expect(keys.indexOf('favorite_count')).toBe(keys.indexOf('like_count') + 1)
  })

  beforeEach(() => {
    setActivePinia(createPinia())
    delete routeRef.current.query.tab
    delete routeRef.current.query.sort
    api.getArticleSeries.mockReset().mockResolvedValue({ code: 0, data: [] })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    window.$dialog = { confirm: ({ confirm }) => confirm() }
  })

  // naive-ui 2.45.3 用 tab prop 渲染不出标签文字, 页面改用 #tab 插槽
  it('状态标签显示全部 / 公开 / 私密 / 草稿箱 / 定时 / 回收站', () => {
    const wrapper = mountPage()
    const labels = wrapper.findAll('.n-tabs-tab__label').map(e => e.text())

    expect(labels).toEqual(['全部', '公开', '私密', '草稿箱', '定时', '回收站'])
  })

  // 定时标签页把 status=4 传给列表接口; 状态列显示「定时」而不是「未知」
  it('定时标签页按 status=4 查询', async () => {
    const wrapper = mountPage()
    await wrapper.vm.handleTabChange('scheduled')

    expect(wrapper.vm.extraParams.status).toBe(4)
    const statusColumn = wrapper.vm.columns.find(c => c.key === 'status')
    const tag = statusColumn.render({ status: 4, publish_at: '2026-12-11T08:00:00' })
    expect(tag.children.default()).toBe('定时')
    expect(tag.props.title).toContain('定时发布于')
  })

  // 定时页签多一列发布时间: 只看这一页时不用逐条悬浮才知道什么时候上线
  it('定时标签页多一列发布时间, 其他页签没有', async () => {
    const wrapper = mountPage()
    expect(wrapper.vm.columns.some(c => c.key === 'publish_at')).toBe(false)

    await wrapper.vm.handleTabChange('scheduled')
    const column = wrapper.vm.columns.find(c => c.key === 'publish_at')
    expect(column).toBeTruthy()
    // 列插在创建时间前面
    expect(wrapper.vm.columns.findIndex(c => c.key === 'publish_at'))
      .toBeLessThan(wrapper.vm.columns.findIndex(c => c.key === 'created_at'))
    expect(column.render({ publish_at: '2026-12-11T08:00:00' }).children).toBe('2026-12-11 08:00')
    expect(column.render({}).children).toBe('—')
  })

  // 用户手动换筛选要写回地址: keep-alive 重新激活 / 点回标签时按最后选择的
  // 筛选恢复, 而不是进来时的 ?tab=
  it('手动切换筛选把 tab 写回地址', () => {
    const wrapper = mountPage()
    routerMock.replace.mockClear()

    wrapper.vm.handleTabChange('delete')
    expect(routerMock.replace).toHaveBeenCalledWith({ path: '/article/list', query: { tab: 'delete' } })

    routerMock.replace.mockClear()
    wrapper.vm.handleTabChange('all')
    expect(routerMock.replace).toHaveBeenCalledWith({ path: '/article/list', query: {} })
  })

  // 专栏筛选的下拉: 后台能筛到草稿 / 私密的专栏, 所以用专门的接口
  it('专栏下拉列加载所有专栏名', async () => {
    api.getArticleSeries.mockResolvedValue({ code: 0, data: ['Go 进阶', 'Vue'] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.seriesOptions).toHaveLength(2))

    expect(wrapper.vm.seriesOptions).toEqual([
      { label: 'Go 进阶', value: 'Go 进阶' },
      { label: 'Vue', value: 'Vue' },
    ])
    expect(wrapper.vm.queryItems.series).toBeNull()
  })

  // 创建日期筛选: 起止两个选择器, 选完即搜
  it('创建日期筛选渲染起止两个日期选择器', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenCalled())

    expect(wrapper.findAll('.n-date-picker')).toHaveLength(2)
    expect(wrapper.text()).toContain('创建')
  })

  // 排序: 选择「最近更新」后传给列表接口
  it('排序传给列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenCalled())
    expect(wrapper.vm.queryItems.sort).toBeNull()

    wrapper.vm.queryItems.sort = 'updated'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getArticles).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: 'updated',
    })))
  })

  // 仪表盘的「收藏量」卡片带着 ?sort=favorite 进来, 首屏就按收藏量排序
  it('带着 ?sort=favorite 进来按收藏量排序, 换排序写回地址', async () => {
    routeRef.current.query.sort = 'favorite'
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: 'favorite',
    })))
    expect(wrapper.vm.sortOptions.map(option => option.value)).toContain('favorite')

    routerMock.replace.mockClear()
    wrapper.vm.queryItems.sort = 'created'
    wrapper.vm.handleSortChange()
    expect(routerMock.replace).toHaveBeenCalledWith({ path: '/article/list', query: { sort: 'created' } })
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: 'created',
    })))
  })

  // 定时页签默认按发布时间升序看排期, 切走恢复默认
  it('定时页签默认按发布时间排序', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenCalled())

    wrapper.vm.handleTabChange('scheduled')
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 4,
      sort: 'publish',
    })))
    expect(wrapper.vm.sortOptions.map(option => option.value)).toContain('publish')
    // 定时页签看排期, 不提供按收藏量排
    expect(wrapper.vm.sortOptions.map(option => option.value)).not.toContain('favorite')

    wrapper.vm.handleTabChange('all')
    await vi.waitFor(() => expect(wrapper.vm.queryItems.sort).toBeNull())
    expect(wrapper.vm.sortOptions.map(option => option.value)).not.toContain('publish')
    expect(wrapper.vm.sortOptions.map(option => option.value)).toContain('favorite')
  })

  // 创建日期筛选: 起止写进请求参数, 清掉后不再传
  it('创建日期区间传给列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenCalled())
    expect(wrapper.vm.queryItems.date_from).toBeNull()
    expect(wrapper.vm.queryItems.date_to).toBeNull()

    wrapper.vm.queryItems.date_from = '2026-03-01'
    wrapper.vm.queryItems.date_to = '2026-03-10'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getArticles).toHaveBeenLastCalledWith(expect.objectContaining({
      date_from: '2026-03-01',
      date_to: '2026-03-10',
    })))

    wrapper.vm.queryItems.date_from = null
    wrapper.vm.queryItems.date_to = null
    wrapper.findComponent(CrudTable).vm.handleSearch()
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenLastCalledWith(expect.objectContaining({
      date_from: null,
      date_to: null,
    })))
  })

  it('分类为 null 的文章不会让表格渲染崩掉', async () => { // 回归 A1: 原来是 row.category.name, 遇到导入的草稿会抛在 render 里
    api.getArticles.mockResolvedValue({
      code: 0,
      data: { page_data: [normal, draft], total: 2 },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.findComponent(NDataTable).props('data')).toHaveLength(2))
    await wrapper.vm.$nextTick()

    const text = wrapper.text()
    expect(text).toContain('项目')
    expect(text).toContain('无') // 没有分类时展示「无」

    // 「全部」标签页里直接显示状态; 标签页文字也有「草稿箱」, 所以只查 NTag
    const tagTexts = wrapper.findAllComponents(NTag).map(tag => tag.text())
    expect(tagTexts).toContain('公开')
    expect(tagTexts).toContain('草稿')

    // 创建时间和更新时间分开显示, 不再把 updated_at 标成发布时间
    expect(text).toContain('2026-08-01')
    expect(text).toContain('2026-08-02')
  })

  it('专栏列显示专栏名, 不属于专栏显示无', async () => {
    api.getArticles.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...normal, series: 'Go 进阶' }, draft], total: 2 },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.findComponent(NDataTable).props('data')).toHaveLength(2))
    await wrapper.vm.$nextTick()

    const seriesColumn = wrapper.vm.columns.find(c => c.key === 'series')
    expect(seriesColumn).toBeTruthy()
    const text = wrapper.text()
    expect(text).toContain('Go 进阶')
    expect(text).toContain('无')
  })

  it('删除文章会把结果 return 出去, 让 useCRUD 能拿到业务码', async () => {
    // 回归 A3: updateOrDeleteArticles 少了 return, useCRUD 里 await 到 undefined,
    // 删成功不弹提示, 失败也捕获不到
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [normal], total: 1 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getArticles).toHaveBeenCalled())

    const ret = wrapper.vm.updateOrDeleteArticles(JSON.stringify([3]))
    expect(ret).toBeInstanceOf(Promise)
    await expect(ret).resolves.toMatchObject({ code: 0 })
  })

  // 乐观更新: 失败后必须回滚, 否则开关显示已置顶而后端没变
  // (菜单/接口/用户三个页面的同类开关都在 catch 里回滚, 只有这里漏了)
  it('置顶失败后回滚开关状态', async () => {
    api.updateArticleTop.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    const row = { id: 3, is_top: false }

    await wrapper.vm.handleUpdateTop(row)

    expect(row.is_top).toBe(false)
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  it('置顶成功后保留新状态并提示', async () => {
    api.updateArticleTop.mockResolvedValue({ code: 0 })
    const wrapper = mountPage()
    const row = { id: 3, is_top: false }

    await wrapper.vm.handleUpdateTop(row)

    expect(row.is_top).toBe(true)
    expect(window.$message.success).toHaveBeenCalledWith('已成功置顶')
  })

  // 相邻的置顶/审核/删除都有提示, 只有恢复原来既不 catch 也不提示
  it('从回收站恢复会提示成功', async () => {
    api.softDeleteArticle.mockResolvedValue({ code: 0 })
    const wrapper = mountPage()

    await wrapper.vm.handleRestore({ id: 3 })

    expect(api.softDeleteArticle).toHaveBeenCalledWith([3], false)
    expect(window.$message.success).toHaveBeenCalledWith('已恢复该文章')
  })

  // 置顶 / 恢复 / 批量恢复只改记录状态, 不该把用户送回第 1 页
  it('置顶和回收站恢复后都留在当前页', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ refresh, handleSearch: vi.fn(), selections: [], tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const wrapper = mount(ArticleList, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    await wrapper.vm.handleUpdateTop({ id: 3, is_top: false })
    expect(refresh).toHaveBeenLastCalledWith(false)
    await wrapper.vm.handleRestore({ id: 3 })
    expect(refresh).toHaveBeenLastCalledWith(false)
    await wrapper.vm.handleBatchRestore([3, 4])
    expect(refresh).toHaveBeenLastCalledWith(false)
  })

  // 批量转私密 / 草稿: 一次处理一批, 提示里带篇数, 成功后留在当前页
  it('批量私密 / 转草稿调用批量状态接口并提示篇数', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ refresh, handleSearch: vi.fn(), selections: [], tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const wrapper = mount(ArticleList, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    await wrapper.vm.handleBatchStatus(2, [3, 4])
    expect(api.batchUpdateArticleStatus).toHaveBeenCalledWith([3, 4], 2)
    expect(window.$message.success).toHaveBeenCalledWith('已把 2 篇文章设为私密')
    expect(refresh).toHaveBeenLastCalledWith(false)

    await wrapper.vm.handleBatchStatus(3, [5])
    expect(api.batchUpdateArticleStatus).toHaveBeenLastCalledWith([5], 3)
    expect(window.$message.success).toHaveBeenLastCalledWith('已把 1 篇文章转为草稿')
  })

  // 立即发布: 定时页签里的批量发布, 按后端返回的数量提示, 跳过项要说清楚
  it('立即发布定时文章按后端返回的数量提示', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ refresh, handleSearch: vi.fn(), selections: [], tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const wrapper = mount(ArticleList, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    api.publishArticlesNow.mockResolvedValueOnce({ code: 0, data: { published: 2, skipped: 1 } })
    await wrapper.vm.handlePublishNow([7, 8, 9])
    expect(api.publishArticlesNow).toHaveBeenCalledWith([7, 8, 9])
    expect(window.$message.warning).toHaveBeenCalledWith('已发布 2 篇，跳过 1 篇非定时文章')
    expect(refresh).toHaveBeenLastCalledWith(false)

    api.publishArticlesNow.mockResolvedValueOnce({ code: 0, data: { published: 0, skipped: 2 } })
    await wrapper.vm.handlePublishNow([7, 8])
    expect(window.$message.info).toHaveBeenCalledWith('选中的文章都不是定时状态，没有发布')
  })

  it('立即发布未选择时只提示不发请求', async () => {
    const wrapper = mountPage()

    await wrapper.vm.handlePublishNow([])

    expect(api.publishArticlesNow).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('请选择要发布的文章')
  })

  // 立即发布只在定时页签出现: 其他页签里的文章都不是待发布状态
  it('立即发布按钮只在定时页签出现', async () => {
    const wrapper = mountPage()
    expect(wrapper.text()).not.toContain('立即发布')

    wrapper.vm.handleChangeTab('scheduled')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('立即发布')
  })

  it('批量改状态未选择时只提示不发请求', async () => {
    const wrapper = mountPage()

    await wrapper.vm.handleBatchStatus(2, [])

    expect(api.batchUpdateArticleStatus).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalled()
  })

  // 公开要校验正文, 不进批量入口; 批量入口只在未删除列表里出现
  it('未删除列表提供批量入口, 回收站没有', async () => {
    const wrapper = mountPage()
    expect(wrapper.text()).toContain('批量私密')
    expect(wrapper.text()).toContain('批量转草稿')
    expect(wrapper.text()).toContain('批量改分类')
    expect(wrapper.text()).toContain('批量改专栏')

    wrapper.vm.handleChangeTab('delete')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('批量私密')
    expect(wrapper.text()).not.toContain('批量转草稿')
    expect(wrapper.text()).not.toContain('批量改分类')
    expect(wrapper.text()).not.toContain('批量改专栏')
  })

  // 批量改分类: 整理文章时一次把几篇移到同一个分类, 0 表示未分类
  it('批量改分类弹窗选分类后调用接口并提示目标分类', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        const selections = ref([3, 4])
        expose({ refresh, handleSearch: vi.fn(), selections, tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const wrapper = mount(ArticleList, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    wrapper.vm.openBatchCategory()
    expect(wrapper.vm.categoryModalVisible).toBe(true)

    wrapper.vm.batchCategoryId = 0
    await wrapper.vm.handleBatchCategory()

    expect(api.batchUpdateArticleCategory).toHaveBeenCalledWith([3, 4], 0)
    expect(window.$message.success).toHaveBeenCalledWith('已把 2 篇文章移到「未分类」')
    expect(refresh).toHaveBeenLastCalledWith(false)
    expect(wrapper.vm.categoryModalVisible).toBe(false)
  })

  it('批量改分类未选分类时只提示不发请求', async () => {
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        const selections = ref([3])
        expose({ refresh: vi.fn(), handleSearch: vi.fn(), selections, tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const wrapper = mount(ArticleList, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })
    wrapper.vm.openBatchCategory()

    await wrapper.vm.handleBatchCategory()

    expect(api.batchUpdateArticleCategory).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('请选择目标分类')
  })

  // 批量改专栏: 一次把几篇归到同一个专栏, 「移出专栏」传空串
  it('批量改专栏选专栏后调用接口并提示', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        const selections = ref([3, 4])
        expose({ refresh, handleSearch: vi.fn(), selections, tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const wrapper = mount(ArticleList, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    wrapper.vm.openBatchSeries()
    expect(wrapper.vm.seriesModalVisible).toBe(true)
    await nextTick()
    // 允许直接输入新专栏名 (tag), 整理导入文章时不用先逐篇建专栏
    expect(wrapper.findAllComponents(NSelect).some(select => select.props('tag'))).toBe(true)

    wrapper.vm.batchSeries = 'Go 进阶'
    await wrapper.vm.handleBatchSeries()

    expect(api.batchUpdateArticleSeries).toHaveBeenCalledWith([3, 4], 'Go 进阶')
    expect(window.$message.success).toHaveBeenCalledWith('已把 2 篇文章归到专栏「Go 进阶」')
    expect(refresh).toHaveBeenLastCalledWith(false)
    expect(wrapper.vm.seriesModalVisible).toBe(false)

    // 移出专栏: 空串
    routerMock.replace.mockClear()
    wrapper.vm.openBatchSeries()
    wrapper.vm.batchSeries = ''
    await wrapper.vm.handleBatchSeries()
    expect(api.batchUpdateArticleSeries).toHaveBeenLastCalledWith([3, 4], '')
    expect(window.$message.success).toHaveBeenLastCalledWith('已把 2 篇文章移出专栏')
  })

  it('批量改专栏未选专栏时只提示不发请求', async () => {
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        const selections = ref([3])
        expose({ refresh: vi.fn(), handleSearch: vi.fn(), selections, tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const wrapper = mount(ArticleList, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })
    wrapper.vm.openBatchSeries()

    await wrapper.vm.handleBatchSeries()

    expect(api.batchUpdateArticleSeries).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('请选择目标专栏')
  })

  // 批量改标签: 加 / 移除共用一个弹窗
  it('批量改标签按所选模式调用接口并刷新', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        const selections = ref([3, 4])
        expose({ refresh, handleSearch: vi.fn(), selections, tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const wrapper = mount(ArticleList, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    wrapper.vm.openBatchTags()
    expect(wrapper.vm.tagModalVisible).toBe(true)

    wrapper.vm.batchTagIds = [7, 8]
    wrapper.vm.batchTagMode = 'remove'
    await wrapper.vm.handleBatchTags()

    expect(api.batchUpdateArticleTags).toHaveBeenCalledWith([3, 4], [7, 8], 'remove')
    expect(window.$message.success).toHaveBeenCalledWith('已为 2 篇文章移除 2 个标签')
    expect(refresh).toHaveBeenLastCalledWith(false)
    expect(wrapper.vm.tagModalVisible).toBe(false)
  })

  it('批量改标签未选标签时只提示不发请求', async () => {
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        const selections = ref([3])
        expose({ refresh: vi.fn(), handleSearch: vi.fn(), selections, tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const wrapper = mount(ArticleList, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })
    wrapper.vm.openBatchTags()

    await wrapper.vm.handleBatchTags()

    expect(api.batchUpdateArticleTags).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('请选择标签')
  })

  it('恢复失败不抛出未捕获的 rejection', async () => {
    api.softDeleteArticle.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()

    await expect(wrapper.vm.handleRestore({ id: 3 })).resolves.toBeUndefined()
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  // 回收站里的「删除」是物理删除, 文案必须和普通 tab 的软删除区分开
  it('回收站的行内删除确认文案说明是永久删除', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(c => c.key === 'actions')

    wrapper.vm.handleChangeTab('delete')
    await wrapper.vm.$nextTick()
    const recyclePop = actions.render({ id: 3, is_delete: 1, status: 1 })[1]
    expect(recyclePop.children.default().children).toContain('永久删除')

    wrapper.vm.handleChangeTab('all')
    await wrapper.vm.$nextTick()
    const normalPop = actions.render(normal)[1]
    expect(normalPop.children.default().children).toBe('确定删除该文章吗？')
  })

  it('回收站的批量删除确认文案说明是永久删除', async () => {
    const wrapper = mountPage()
    wrapper.vm.handleChangeTab('delete')
    await wrapper.vm.$nextTick()

    const dialog = vi.fn()
    window.$dialog = { confirm: dialog }
    // 直接改表格内部的多选状态, 让批量按钮可用
    const table = wrapper.findComponent(CrudTable)
    table.vm.$.exposed.selections.value = [3]
    await wrapper.vm.$nextTick()
    const btn = wrapper.findAll('button').find(b => b.text().includes('批量删除'))
    await btn.trigger('click')

    expect(dialog).toHaveBeenCalled()
    expect(dialog.mock.calls[0][0].content).toContain('永久删除')
  })

  // 回收站批量删除是物理删除, 一次删多了要能批量恢复, 否则只能逐条点
  it('回收站支持批量恢复', async () => {
    api.softDeleteArticle.mockResolvedValue({ code: 0 })
    const wrapper = mountPage()

    await wrapper.vm.handleBatchRestore([3, 4])

    expect(api.softDeleteArticle).toHaveBeenCalledWith([3, 4], false)
    expect(window.$message.success).toHaveBeenCalledWith('已恢复 2 篇文章')
  })

  it('没选文章时批量恢复只提示, 不调接口', async () => {
    api.softDeleteArticle.mockClear()
    const wrapper = mountPage()

    await wrapper.vm.handleBatchRestore([])

    expect(api.softDeleteArticle).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('请选择要恢复的数据')
  })

  it('导入放行 Markdown 与 WordPress 导出文件, 拦住其他后缀', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()

    expect(wrapper.vm.beforeUpload({ file: { name: 'a.md' } })).toBe(true)
    expect(wrapper.vm.beforeUpload({ file: { name: 'a.markdown' } })).toBe(true)
    expect(wrapper.vm.beforeUpload({ file: { name: 'a.MD' } })).toBe(true)
    expect(wrapper.vm.beforeUpload({ file: { name: 'wordpress.xml' } })).toBe(true)
    expect(wrapper.vm.beforeUpload({ file: { name: 'a.txt' } })).toBe(false)
  })

  it('导入前按类型检查大小: Markdown 5MB, WordPress 导出 20MB', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()
    const MB = 1024 * 1024

    expect(wrapper.vm.beforeUpload({ file: { name: 'a.md', file: { size: 6 * MB } } })).toBe(false)
    expect(wrapper.vm.beforeUpload({ file: { name: 'wp.xml', file: { size: 15 * MB } } })).toBe(true)
    expect(wrapper.vm.beforeUpload({ file: { name: 'wp.xml', file: { size: 21 * MB } } })).toBe(false)
    expect(window.$message.error).toHaveBeenCalledWith('文件太大：Markdown 最大 5MB，WordPress 导出最大 20MB')
  })

  // NUpload 对非 2xx 只触发 error: 413/502/超时原来都没绑, 导入静默失败
  it('导入上传失败时提示, 413 说明大小限制', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()

    wrapper.vm.afterUploadError({ event: { target: { status: 413, response: '<html>413</html>' } } })
    expect(window.$message.error).toHaveBeenCalledWith('文件太大：Markdown 最大 5MB，WordPress 导出最大 20MB')

    wrapper.vm.afterUploadError({ event: {} })
    expect(window.$message.error).toHaveBeenCalledWith('文章导入失败，请稍后重试')
  })

  it('wordpress 导入后提示导入/跳过数量', async () => {
    api.getArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()

    wrapper.vm.afterUpload({
      event: { target: { response: JSON.stringify({ code: 0, data: { imported: 3, skipped: 1, failed: 0 } }) } },
    })
    expect(window.$message.success).toHaveBeenCalledWith('导入 3 篇，跳过 1 篇')
  })

  // 演示站只有 mock 适配器 (拦 axios), 导出 / 导入是原生 fetch 和 NUpload,
  // 点下去只会打到静态站吃 404; 提前提示不可用
  it('mock 演示站里导出与导入直接提示不可用', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountPage()

    await wrapper.vm.exportArticles([3])
    expect(fetchMock).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('演示站没有后端，导出功能不可用')

    expect(wrapper.vm.beforeUpload({ file: { name: 'a.md' } })).toBe(false)
    expect(window.$message.info).toHaveBeenCalledWith('演示站没有后端，导入功能不可用')

    vi.unstubAllEnvs()
  })

  // 批量导出走后端 zip: 以前每篇触发一次下载, 选几十篇时会被浏览器拦截
  it('批量导出下载后端返回的 zip', async () => {
    const blob = new Blob(['zip'])
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: key => (key === 'Content-Type' ? 'application/zip' : 'attachment; filename="articles-20261206-001122.zip"') },
      blob: async () => blob,
    })
    vi.stubGlobal('fetch', fetchMock)
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const wrapper = mountPage()

    await wrapper.vm.exportArticles([3, 4])

    expect(fetchMock).toHaveBeenCalledWith('/api/article/export', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      body: '[3,4]',
    }))
    expect(click).toHaveBeenCalled()
    expect(window.$message.success).toHaveBeenCalledWith('已导出 2 篇文章')
    click.mockRestore()
  })

  // 业务错误也是 HTTP 200 + JSON, 不能把报错内容存成假的 zip
  it('导出接口返回 JSON 错误时不下载文件', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: key => (key === 'Content-Type' ? 'application/json; charset=utf-8' : null) },
      json: async () => ({ code: 1201, message: 'TOKEN 不存在，请重新登陆' }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const wrapper = mountPage()

    await wrapper.vm.exportArticles([3])

    expect(click).not.toHaveBeenCalled()
    expect(window.$message.error).toHaveBeenCalledWith('TOKEN 不存在，请重新登陆')
    click.mockRestore()
  })

  // 导出走原生 fetch, 绕过了拦截器: 登录过期也要强制下线
  it('导出接口返回登录过期时强制下线', async () => {
    const authStore = useAuthStore()
    const offline = vi.spyOn(authStore, 'forceOffline').mockImplementation(() => {})
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json; charset=utf-8' },
      json: async () => ({ code: 1210, message: '登录已过期' }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountPage()

    await wrapper.vm.exportArticles([3])

    expect(offline).toHaveBeenCalled()
    offline.mockRestore()
  })

  // 导出请求在途时换了账号: 旧账号的 1210 不能把新会话踢下线
  it('换账号后旧账号的导出 1210 不影响新会话', async () => {
    const authStore = useAuthStore()
    authStore.setLoggedIn()
    const offline = vi.spyOn(authStore, 'forceOffline').mockImplementation(() => {})
    const fetchMock = vi.fn().mockImplementation(() => {
      // 请求在途时换成新会话
      bumpSessionEpoch()
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json; charset=utf-8' },
        json: async () => ({ code: 1210, message: '登录已过期' }),
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountPage()

    await wrapper.vm.exportArticles([3])

    expect(offline).not.toHaveBeenCalled()
    offline.mockRestore()
  })

  // 选中的文章可能已被别人删掉: 按后端给的实际篇数提示, 不按选中数
  it('导出数量按实际存在的文章提示', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: key => ({
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="articles.zip"',
          'X-Exported-Count': '1',
        })[key] ?? null,
      },
      blob: async () => new Blob(['zip']),
    })
    vi.stubGlobal('fetch', fetchMock)
    URL.createObjectURL = vi.fn(() => 'blob:mock')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const wrapper = mountPage()

    await wrapper.vm.exportArticles([3, 4])

    expect(window.$message.warning).toHaveBeenCalledWith('已导出 1 篇文章，1 篇已不存在')
    expect(window.$message.success).not.toHaveBeenCalled()
    click.mockRestore()
  })

  // 批量删除在途时再次确认不能重复发同一批 DELETE
  it('批量删除在途时重复确认只发一次请求', async () => {
    const wrapper = mountPage()
    const confirms = []
    window.$dialog = { confirm: opts => confirms.push(opts) }
    const table = wrapper.findComponent(CrudTable)
    table.vm.$.exposed.selections.value = [3]
    await wrapper.vm.$nextTick()
    await wrapper.findAll('button').find(b => b.text().includes('批量删除')).trigger('click')

    let resolveDelete
    api.softDeleteArticle.mockReset().mockImplementation(() => new Promise((r) => {
      resolveDelete = r
    }))
    const first = confirms[0].confirm()
    const second = confirms[0].confirm()
    await wrapper.vm.$nextTick()

    expect(api.softDeleteArticle).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.deleting).toBe(true)
    // 行内删除按钮没有 loading: 被守卫吞掉时至少要让用户知道
    expect(window.$message.info).toHaveBeenCalledWith('正在删除，请稍候')

    resolveDelete({ code: 0 })
    await Promise.all([first, second])
  })

  // 批量恢复没有确认框, 弱网下连点两次会发两次 PUT
  it('批量恢复在途时重复点击只发一次请求', async () => {
    let resolveRestore
    api.softDeleteArticle.mockReset().mockImplementation(() => new Promise((r) => {
      resolveRestore = r
    }))
    const wrapper = mountPage()

    const first = wrapper.vm.handleBatchRestore([3])
    const second = wrapper.vm.handleBatchRestore([3])
    await wrapper.vm.$nextTick()

    expect(api.softDeleteArticle).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.restoring).toBe(true)

    resolveRestore({ code: 0 })
    await Promise.all([first, second])
    expect(wrapper.vm.restoring).toBe(false)
  })

  // 导出在途时连点会下载两份, 还会重复生成 zip
  it('导出在途时重复点击只发一次请求', async () => {
    const fetchMock = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountPage()

    wrapper.vm.exportArticles([3])
    wrapper.vm.exportArticles([3])
    await wrapper.vm.$nextTick()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.exporting).toBe(true)
  })

  it('导出时没选文章只提示, 不发请求', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountPage()

    await wrapper.vm.exportArticles([])

    expect(fetchMock).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('请选择要导出的数据')
  })

  // 分类/标签选项加载失败原来只有一闪而过的全局 toast, 下拉框静默为空
  it('分类选项加载失败时可重试', async () => {
    api.getCategoryOption.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.categoryError).toBe(true))

    api.getCategoryOption.mockResolvedValueOnce({ code: 0, data: [{ value: 1, label: '项目' }] })
    await wrapper.vm.loadCategoryOptions()

    expect(wrapper.vm.categoryError).toBe(false)
    expect(wrapper.vm.categoryOptions).toEqual([{ value: 1, label: '项目' }])
  })

  // 仪表盘的「回收站文章」数字是按 is_delete=true 统计的, 点进来要落在回收站
  it('从仪表盘回收站入口进来直接落在回收站', () => {
    routeRef.current.query.tab = 'delete'
    const wrapper = mountPage()

    expect(wrapper.vm.extraParams.is_delete).toBe(1)
  })

  // 页面实例按 route.name 复用后, 同页 query 变化不会重挂载;
  // 浏览器前进/后退、外部带 ?tab= 进来时要能同步筛选
  // CI 上这台机器偶尔被别的 job 拖慢; vi.waitFor 默认只等 1s, 和 it 的超时不是一回事,
  // 所以每个 waitFor 都要单独放宽, 断言本身是等状态, 放宽不会把真正的回归藏起来
  it('地址栏 tab 变化时同步筛选 (前进 / 后退)', async () => {
    const waitFor = fn => vi.waitFor(fn, { timeout: 15000 })
    const wrapper = mountPage()
    await waitFor(() => expect(wrapper.vm.currentTab).toBe('all'))

    routeRef.current.query.tab = 'draft'
    // watcher 在微任务里跑, 先等一轮再轮询, 避免把调度延迟当成没同步
    await nextTick()
    await waitFor(() => expect(wrapper.vm.currentTab).toBe('draft'))
    expect(wrapper.vm.extraParams.status).toBe(3)

    routeRef.current.query.tab = 'delete'
    await nextTick()
    await waitFor(() => expect(wrapper.vm.currentTab).toBe('delete'))
    expect(wrapper.vm.extraParams.is_delete).toBe(1)
  }, 45000)

  // keep-alive 会保留上次看的标签页: 已经缓存过本页时再从仪表盘点进回收站,
  // 只在 activated 里按 needRefresh 刷新不够, 要按地址里的 tab 切过去
  it('缓存的页面从仪表盘带 tab 再进来时切到回收站', async () => {
    const handleSearch = vi.fn()
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ handleSearch, refresh, selections: [], tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const Host = defineComponent({
      components: { ArticleList },
      setup() {
        const show = ref(true)
        return { show }
      },
      template: '<KeepAlive><ArticleList v-if="show" /></KeepAlive>',
    })
    const wrapper = mount(Host, {
      global: {
        stubs: {
          CrudTable: CrudTableStub,
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
        },
      },
    })
    await vi.waitFor(() => expect(handleSearch).toHaveBeenCalled())
    expect(wrapper.findComponent(ArticleList).vm.extraParams.is_delete).toBe(0)

    routeRef.current.query.tab = 'delete'
    wrapper.vm.show = false
    await wrapper.vm.$nextTick()
    wrapper.vm.show = true
    await vi.waitFor(() => expect(handleSearch).toHaveBeenCalledTimes(2))

    expect(wrapper.findComponent(ArticleList).vm.extraParams.is_delete).toBe(1)
    const active = wrapper.findAll('.n-tabs-tab').find(e => e.classes().includes('n-tabs-tab--active'))
    expect(active?.text()).toContain('回收站')
    wrapper.unmount()
  })

  // 缓存的页面再从仪表盘点「收藏量」进来: 首屏不会重跑, activated 里按地址里的排序重查
  it('缓存的页面带 sort=favorite 再进来时按收藏量排序', async () => {
    const handleSearch = vi.fn()
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ handleSearch, refresh, selections: [], tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const Host = defineComponent({
      components: { ArticleList },
      setup() {
        const show = ref(true)
        return { show }
      },
      template: '<KeepAlive><ArticleList v-if="show" /></KeepAlive>',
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
    expect(wrapper.findComponent(ArticleList).vm.queryItems.sort).toBeNull()

    routeRef.current.query.sort = 'favorite'
    wrapper.vm.show = false
    await wrapper.vm.$nextTick()
    wrapper.vm.show = true
    await vi.waitFor(() => expect(handleSearch).toHaveBeenCalledTimes(2))

    expect(wrapper.findComponent(ArticleList).vm.queryItems.sort).toBe('favorite')
    wrapper.unmount()
    delete routeRef.current.query.sort
  })

  // 页面是 keep-alive 的: 切走期间新增/删除文章、分类或标签改名, 切回来要
  // 重新拉列表和两个下拉选项, 否则表格和筛选框都是上一份快照
  it('缓存页面再次激活时刷新列表和分类/标签选项', async () => {
    api.getCategoryOption.mockClear()
    api.getTagOption.mockClear()
    const handleSearch = vi.fn()
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ handleSearch, refresh, selections: [], tableData: [], exporting: false })
        return () => h('div')
      },
    })
    const Host = defineComponent({
      components: { ArticleList },
      setup() {
        const show = ref(true)
        return { show }
      },
      template: '<KeepAlive><ArticleList v-if="show" /></KeepAlive>',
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
    expect(api.getCategoryOption).toHaveBeenCalledTimes(1)
    expect(api.getTagOption).toHaveBeenCalledTimes(1)

    wrapper.vm.show = false
    await wrapper.vm.$nextTick()
    wrapper.vm.show = true
    // 切回来刷新当前页, 不回第 1 页
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(refresh).toHaveBeenCalledWith(false)

    expect(api.getCategoryOption).toHaveBeenCalledTimes(2)
    expect(api.getTagOption).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})
