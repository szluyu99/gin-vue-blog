import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { resetPopularTagsCache } from '@/composables/usePopularTags'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { clearPosition, savePosition } from '@/utils/readingProgress'
import { addHistory, loadHistory, SEARCH_HISTORY_KEY } from '@/utils/searchHistory'

import SearchPage from './index.vue'

const routeState = vi.hoisted(() => ({ query: { keyword: '并发' } }))
const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => routerMock,
}))

vi.mock('@/api', () => ({
  default: {
    searchArticlesPage: vi.fn(),
    getCategorys: vi.fn(),
    getTags: vi.fn(),
    getSeriesList: vi.fn(),
  },
}))

function mountPage(options = {}) {
  return mount(SearchPage, {
    global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
    ...options,
  })
}

describe('搜索页', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
    localStorage.removeItem(SEARCH_HISTORY_KEY)
    clearReadHistory()
    resetPopularTagsCache()
    routeState.query = { keyword: '并发' }
    routerMock.push.mockClear()
    routerMock.replace.mockReset()
    api.getCategorys.mockReset().mockResolvedValue({
      code: 0,
      data: [{ id: 1, name: 'Go' }, { id: 2, name: 'Vue' }],
    })
    api.getTags.mockReset().mockResolvedValue({
      code: 0,
      data: [{ id: 7, name: '并发' }, { id: 8, name: 'Gin' }],
    })
    api.getSeriesList.mockReset().mockResolvedValue({
      code: 0,
      data: [{ name: 'Go 进阶', count: 3 }],
    })
    api.searchArticlesPage.mockReset().mockResolvedValue({
      code: 0,
      data: {
        page_data: [{
          id: 1,
          title: '<span>并发</span>',
          content: '正文',
          created_at: '2026-03-05T08:00:00Z',
          category: { id: 1, name: 'Go' },
        }],
        total: 12,
        page_num: 1,
        page_size: 10,
      },
    })
    window.scrollTo = vi.fn()
  })

  // 误输入的一个词可以单独删掉, 其他历史保留
  it('最近搜索的每条都能单独删除', async () => {
    routeState.query = {}
    addHistory('vue')
    addHistory('gin')
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.text()).toContain('最近搜索'))

    await wrapper.find('button[aria-label="删除搜索记录：gin"]').trigger('click')

    expect(wrapper.text()).not.toContain('gin')
    expect(wrapper.text()).toContain('vue')
    expect(loadHistory()).toEqual(['vue'])
  })

  // 独立搜索页的结果卡片也标出读过的文章
  it('结果项标出读过的文章', async () => {
    recordReadHistory({ id: 1, title: '并发' })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    expect(wrapper.text()).toContain('已读')
  })

  it('读到一半的结果显示阅读进度', async () => {
    recordReadHistory({ id: 1, title: '并发' })
    savePosition(1, 42)
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    expect(wrapper.text()).toContain('读到 42%')
    clearPosition(1)
  })

  // Esc 清空输入并回到不带关键词的搜索页, 不用去点右边的小叉
  it('按 Esc 清空搜索词', async () => {
    const wrapper = mountPage()
    const input = wrapper.find('input[aria-label="搜索文章标题或内容"]')
    await input.setValue('并发')

    await input.trigger('keydown', { key: 'Escape' })

    expect(input.element.value).toBe('')
    expect(routerMock.replace).toHaveBeenCalledWith({ path: '/search', query: {} })
  })

  // 输入法组词时按回车是在选字, 不能提交搜索
  it('输入法组词时回车不提交', async () => {
    const wrapper = mountPage()
    const input = wrapper.find('input[aria-label="搜索文章标题或内容"]')
    input.element.dispatchEvent(new Event('compositionstart'))
    await input.setValue('Go')

    await wrapper.find('form').trigger('submit')
    expect(routerMock.push).not.toHaveBeenCalled()

    input.element.dispatchEvent(new Event('compositionend'))
    await wrapper.find('form').trigger('submit')
    expect(routerMock.push).toHaveBeenCalledWith(expect.objectContaining({ path: '/search' }))
  })

  // 搜索结果带发布日期与分类: 只有标题和摘要时分不清新旧、看不出归属
  it('结果项显示发布日期与分类', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    expect(wrapper.text()).toContain('2026-03-05')
    expect(wrapper.text()).toContain('Go')
  })

  it('按地址栏关键字加载第一页', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    expect(api.searchArticlesPage).toHaveBeenCalledWith(expect.objectContaining({
      keyword: '并发',
      page_num: 1,
      page_size: 10,
    }))
    expect(wrapper.vm.total).toBe(12)
    expect(wrapper.vm.pageCount).toBe(2)
  })

  it('分类下拉列出分类, 切换后写回地址', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.categories).toHaveLength(2))

    const select = wrapper.find('#search-category')
    expect(select.findAll('option').map(o => o.text())).toEqual(['全部分类', 'Go', 'Vue'])

    await select.setValue('2')
    expect(routerMock.push).toHaveBeenCalledWith({
      path: '/search',
      query: { keyword: '并发', category_id: '2' },
    })
  })

  it('地址里的分类筛选传给搜索接口', async () => {
    routeState.query = { keyword: '并发', category_id: '2' }
    mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalled())

    expect(api.searchArticlesPage).toHaveBeenCalledWith(expect.objectContaining({ category_id: 2 }))
  })

  it('排序下拉列出相关度和最新, 切换后写回地址', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.find('#search-sort').exists()).toBe(true))

    const select = wrapper.find('#search-sort')
    expect(select.findAll('option').map(o => o.text())).toEqual(['相关度', '最新发布'])

    await select.setValue('new')
    expect(routerMock.push).toHaveBeenCalledWith({
      path: '/search',
      query: { keyword: '并发', sort: 'new' },
    })
  })

  it('地址里的排序传给搜索接口', async () => {
    routeState.query = { keyword: '并发', sort: 'new' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalledWith(expect.objectContaining({ sort: 'new' })))

    expect(wrapper.find('#search-sort').element.value).toBe('new')
  })

  it('标签下拉列出标签, 切换后写回地址', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.tags).toHaveLength(2))

    const select = wrapper.find('#search-tag')
    expect(select.findAll('option').map(o => o.text())).toEqual(['全部标签', '并发', 'Gin'])

    await select.setValue('8')
    expect(routerMock.push).toHaveBeenCalledWith(expect.objectContaining({
      path: '/search',
      query: expect.objectContaining({ tag_id: '8' }),
    }))
  })

  it('地址里的标签筛选传给搜索接口', async () => {
    routeState.query = { keyword: '并发', tag_id: '7' }
    mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalled())

    expect(api.searchArticlesPage).toHaveBeenCalledWith(expect.objectContaining({ tag_id: 7 }))
  })

  it('切换专栏筛选写进地址并传给搜索接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalled())
    await vi.waitFor(() => expect(wrapper.find('#search-series').exists()).toBe(true))

    await wrapper.find('#search-series').setValue('Go 进阶')
    expect(routerMock.push).toHaveBeenCalledWith(expect.objectContaining({
      path: '/search',
      query: expect.objectContaining({ series: 'Go 进阶' }),
    }))
  })

  it('地址里的专栏筛选传给搜索接口', async () => {
    routeState.query = { keyword: '并发', series: 'Go 进阶' }
    mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalledWith(expect.objectContaining({ series: 'Go 进阶' })))
  })

  it('发布日期写进地址并传给搜索接口', async () => {
    routeState.query = { keyword: '并发', date_from: '2026-03-01', date_to: '2026-03-10' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalledWith(expect.objectContaining({
      date_from: '2026-03-01',
      date_to: '2026-03-10',
    })))

    expect(wrapper.find('#search-date-from').element.value).toBe('2026-03-01')
    expect(wrapper.find('#search-date-to').element.value).toBe('2026-03-10')
  })

  it('改发布日期后写回地址, 回到第 1 页', async () => {
    routeState.query = { keyword: '并发', page: '2', date_from: '2026-03-01' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.find('#search-date-to').exists()).toBe(true))

    const to = wrapper.find('#search-date-to')
    await to.setValue('2026-03-10')
    await to.trigger('change')

    expect(routerMock.push).toHaveBeenCalledWith({
      path: '/search',
      query: { keyword: '并发', date_from: '2026-03-01', date_to: '2026-03-10' },
    })
  })

  it('起止日期填反时自动交换', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.find('#search-date-from').exists()).toBe(true))

    wrapper.vm.dateFrom = '2026-03-10'
    wrapper.vm.dateTo = '2026-03-01'
    wrapper.vm.handleDateChange()

    expect(wrapper.vm.dateFrom).toBe('2026-03-01')
    expect(wrapper.vm.dateTo).toBe('2026-03-10')
  })

  it('清除筛选时连日期一起清掉', async () => {
    routeState.query = { keyword: '并发', date_from: '2026-03-01', date_to: '2026-03-10' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.dateFrom).toBe('2026-03-01'))

    await wrapper.findAll('button').find(b => b.text() === '清除筛选').trigger('click')

    expect(wrapper.vm.dateFrom).toBe('')
    expect(wrapper.vm.dateTo).toBe('')
    const pushed = routerMock.push.mock.calls.at(-1)[0]
    expect(pushed.query.date_from).toBeUndefined()
    expect(pushed.query.date_to).toBeUndefined()
  })

  // 按 / 聚焦搜索框; 焦点已经在输入框里时不再抢斜杠
  it('按 / 聚焦搜索框, 输入时不被拦截', async () => {
    routeState.query = {}
    const wrapper = mountPage({ attachTo: document.body })
    await wrapper.vm.$nextTick()
    const input = wrapper.find('input[aria-label="搜索文章标题或内容"]')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    expect(document.activeElement).toBe(input.element)

    const typing = document.createElement('input')
    document.body.appendChild(typing)
    typing.focus()
    typing.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    expect(document.activeElement).toBe(typing)
  })

  // 结果数量通过 status 区域播报, 读屏才能知道新结果
  it('结果数量写进 status 播报区', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    expect(wrapper.find('[data-search-status]').text()).toBe('找到 12 篇文章')

    // 0 条时播报「没有找到」
    api.searchArticlesPage.mockResolvedValue({
      code: 0,
      data: { page_data: [], total: 0, page_num: 1, page_size: 10 },
    })
    routeState.query = { keyword: '不存在的词' }
    const empty = mountPage()
    await vi.waitFor(() => expect(empty.find('[data-search-status]').text()).toBe('没有找到相关文章'))
    // 没有结果时也给标签入口
    await vi.waitFor(() => expect(empty.find('[data-empty-tags]').exists()).toBe(true))
    expect(empty.find('[data-empty-tags]').text()).toContain('并发')
  })

  // 手机上筛选面板默认收起, 点「筛选」展开; 桌面靠 lg:block 始终展示
  it('筛选面板默认收起, 点按钮展开', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalled())

    const toggle = wrapper.find('[data-filter-toggle]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    const panel = wrapper.find('[data-search-filters]')
    expect(panel.classes()).toContain('hidden')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(panel.classes()).not.toContain('hidden')
    expect(panel.classes()).toContain('block')
  })

  // 面板收起时也能看出筛了几项
  it('筛选按钮显示已启用的项数', async () => {
    routeState.query = { keyword: '并发', category_id: '1', tag_id: '7' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.find('[data-filter-count]').exists()).toBe(true))
    expect(wrapper.find('[data-filter-count]').text()).toBe('2')
  })

  // 筛选把结果筛没时, 空状态只提示换关键字会让人一直在词上打转
  it('有筛选且没有结果时提供清除筛选入口', async () => {
    routeState.query = { keyword: '并发', date_from: '2026-03-01' }
    api.searchArticlesPage.mockResolvedValue({
      code: 0,
      data: { page_data: [], total: 0, page_num: 1, page_size: 10 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.text()).toContain('没有找到相关文章'))

    const clear = wrapper.findAll('button').find(b => b.text() === '清除筛选后重试')
    expect(clear).toBeTruthy()
    await clear.trigger('click')

    const pushed = routerMock.push.mock.calls.at(-1)[0]
    expect(pushed.query.keyword).toBe('并发')
    expect(pushed.query.date_from).toBeUndefined()
  })

  // 没有结果时给几个之前搜过的词, 点击只带关键字 (不带当前筛选)
  it('没有结果时列出最近搜过的词', async () => {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(['Gin 路由']))
    routeState.query = { keyword: '并发', date_from: '2026-03-01' }
    api.searchArticlesPage.mockResolvedValue({
      code: 0,
      data: { page_data: [], total: 0, page_num: 1, page_size: 10 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.text()).toContain('没有找到相关文章'))

    const suggestions = wrapper.find('[data-search-suggestions]')
    expect(suggestions.exists()).toBe(true)
    // 当前词本身不出现, 历史里的其它词出现
    expect(suggestions.text()).not.toContain('并发')
    const word = suggestions.findAll('button').find(b => b.text() === 'Gin 路由')
    expect(word).toBeTruthy()

    await word.trigger('click')
    const pushed = routerMock.push.mock.calls.at(-1)[0]
    expect(pushed.query).toEqual({ keyword: 'Gin 路由' })
  })

  // 筛选列表没拉回来时, 地址里带的筛选也要能清掉, 否则只能手改 URL
  it('筛选列表加载失败时仍能清除地址里的筛选', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    api.getCategorys.mockRejectedValue(new Error('boom'))
    api.getTags.mockRejectedValue(new Error('boom'))
    routeState.query = { keyword: '并发', category_id: '2' }

    const wrapper = mountPage()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('#search-category').exists()).toBe(false)
    const clear = wrapper.findAll('button').find(b => b.text() === '清除筛选')
    expect(clear).toBeTruthy()
    consoleError.mockRestore()
  })

  it('有筛选时可以一键清除, 保留关键字', async () => {
    routeState.query = { keyword: '并发', category_id: '2', tag_id: '7' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.categories).toHaveLength(2))

    const clear = wrapper.findAll('button').find(b => b.text() === '清除筛选')
    expect(clear).toBeTruthy()
    await clear.trigger('click')

    expect(wrapper.vm.categoryId).toBe('')
    expect(wrapper.vm.tagId).toBe('')
    const pushed = routerMock.push.mock.calls.at(-1)[0]
    expect(pushed.path).toBe('/search')
    expect(pushed.query.keyword).toBe('并发')
    expect(pushed.query.category_id).toBeUndefined()
    expect(pushed.query.tag_id).toBeUndefined()
  })

  it('地址栏带 page 时直接从那一页开始, 翻页写回地址', async () => {
    routeState.query = { keyword: '并发', page: '2' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalledWith(expect.objectContaining({ page_num: 2 })))

    wrapper.vm.handlePageChange(3)
    await vi.waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith({ query: { keyword: '并发', page: '3' } }))
  })

  it('地址里的页码超过总页数时回到最后一页', async () => {
    routeState.query = { keyword: '并发', page: '99' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalledWith(expect.objectContaining({ page_num: 2 })))

    expect(wrapper.vm.page).toBe(2)
  })

  it('搜索结果页写 noindex, 不让搜索引擎抓 ?keyword= 的组合', async () => {
    mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalled())

    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex,follow')
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toContain('并发')
  })

  it('提交搜索时把关键字写进地址栏', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.searchArticlesPage).toHaveBeenCalled())

    wrapper.vm.input = '  索引  '
    wrapper.vm.handleSubmit()
    expect(routerMock.push).toHaveBeenCalledWith({ path: '/search', query: { keyword: '索引' } })

    // 空关键字不跳转
    wrapper.vm.input = ''
    wrapper.vm.handleSubmit()
    expect(routerMock.push).toHaveBeenCalledTimes(1)
  })

  it('输入框限制 100 字', () => {
    const wrapper = mountPage()
    expect(wrapper.find('input').attributes('maxlength')).toBe('100')
  })

  // 回归: 同一个词再点一次「搜索」时地址栏不变, watcher 不触发, 页面毫无反应
  it('关键字没变时再点搜索直接重搜', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    const calls = api.searchArticlesPage.mock.calls.length

    wrapper.vm.input = ' 并发 '
    wrapper.vm.handleSubmit()
    await vi.waitFor(() => expect(api.searchArticlesPage.mock.calls.length).toBe(calls + 1))
    expect(routerMock.push).not.toHaveBeenCalled()
  })

  // 回归: 换关键词时 total 还是上一个词的结果, 配上新关键词会显示「共找到 12 篇与「b」相关」
  it('加载中不显示上一个关键词的结果数', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(12))
    expect(wrapper.text()).toContain('共找到 12 篇与「并发」相关的文章')
    // 结果是异步替换的, 条数放进 live region 让读屏主动播报
    expect(wrapper.findAll('[role="status"]').map(el => el.text()).join()).toContain('共找到 12 篇')

    let resolve
    api.searchArticlesPage.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    wrapper.vm.input = '并发'
    wrapper.vm.handleSubmit()
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.loading).toBe(true)
    // 加载中显示同版式的卡片骨架, 读屏文案是「搜索中」
    expect(wrapper.find('[data-card-skeleton]').exists()).toBe(true)
    expect(wrapper.text()).toContain('搜索中')
    expect(wrapper.text()).not.toContain('共找到')

    resolve({ code: 0, data: { page_data: [], total: 0, page_num: 1, page_size: 10 } })
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.find('[data-card-skeleton]').exists()).toBe(false)
  })

  it('翻页时慢回来的旧页不会盖掉新页', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    let resolveOld
    api.searchArticlesPage
      .mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
      .mockResolvedValueOnce({ code: 0, data: { page_data: [{ id: 3, title: '第三页', content: '' }], total: 30 } })

    wrapper.vm.handlePageChange(2)
    await wrapper.vm.$nextTick()
    wrapper.vm.handlePageChange(3)
    await vi.waitFor(() => expect(wrapper.vm.list[0]?.id).toBe(3))
    expect(wrapper.vm.loading).toBe(false)

    resolveOld({ code: 0, data: { page_data: [{ id: 2, title: '第二页', content: '' }], total: 30 } })
    await new Promise(r => setTimeout(r))
    expect(wrapper.vm.list[0].id).toBe(3)
  })

  it('翻页失败时隐藏分页', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageCount).toBe(2))
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(true)

    api.searchArticlesPage.mockRejectedValue(new Error('boom'))
    wrapper.vm.handlePageChange(2)
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(false)
  })

  // 回归: 搜索失败原来显示「没有找到相关文章」, 看起来像真的没结果
  it('搜索失败显示加载失败而不是无结果', async () => {
    api.searchArticlesPage.mockReset().mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('没有找到相关文章')
  })

  // 以前空状态只有一行灰字, 整页大片留白像没加载完
  it('没有关键字时展示带图标的空状态, 不发请求', async () => {
    routeState.query = {}
    const wrapper = mountPage()
    await wrapper.vm.$nextTick()

    const empty = wrapper.find('[data-empty="idle"]')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain('输入关键字开始搜索')
    expect(empty.find('[class*="magnify"]').exists()).toBe(true)
    expect(api.searchArticlesPage).not.toHaveBeenCalled()
    // 筛选行此时不渲染, 分类不先拉; 标签只拉一次, 用来出「热门标签」入口
    expect(api.getCategorys).not.toHaveBeenCalled()
    expect(api.getTags).toHaveBeenCalledTimes(1)
  })

  // 新访客没有搜索历史, 空闲页不能只有一句提示
  it('空闲状态列出按文章数排序的热门标签, 空标签不出现', async () => {
    routeState.query = {}
    api.getTags.mockResolvedValue({
      code: 0,
      data: [
        { id: 1, name: 'Go', article_count: 3 },
        { id: 2, name: 'Vue', article_count: 9 },
        { id: 3, name: '空标签', article_count: 0 },
        { id: 4, name: 'Gin', article_count: 5 },
      ],
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.find('[data-popular-tags]').exists()).toBe(true))

    const chips = wrapper.findAll('[data-popular-tags] a').map(a => a.text())
    expect(chips[0]).toContain('Vue')
    expect(chips[1]).toContain('Gin')
    expect(chips[2]).toContain('Go')
    expect(chips.join(' ')).not.toContain('空标签')
  })

  // 第一次真正搜索时才拉筛选项, 之后再搜不重复请求
  it('有关键字时才加载筛选项, 且只拉一次', async () => {
    routeState.query = {}
    const idle = mountPage()
    await idle.vm.$nextTick()
    expect(api.getCategorys).not.toHaveBeenCalled()
    // 空闲页为了热门标签已经拉过一次, 从零开始数筛选项的请求
    api.getTags.mockClear()

    routeState.query = { keyword: 'Go' }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategorys).toHaveBeenCalledTimes(1))
    expect(api.getTags).toHaveBeenCalledTimes(1)

    await wrapper.vm.loadFilters()
    expect(api.getCategorys).toHaveBeenCalledTimes(1)
    expect(api.getTags).toHaveBeenCalledTimes(1)
  })

  // 回归: filtersLoaded 只置一次, 一次网络抖动会让筛选行整个会话都不出现
  it('筛选项加载失败后再次搜索会重试', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    api.getCategorys.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategorys).toHaveBeenCalledTimes(1))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('#search-category').exists()).toBe(false)

    await wrapper.vm.loadFilters()
    await vi.waitFor(() => expect(api.getCategorys).toHaveBeenCalledTimes(2))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('#search-category').exists()).toBe(true)
    consoleError.mockRestore()
  })

  // 搜索弹窗有「最近搜索」, 独立搜索页以前没有, 两边历史也不互通
  it('没输入关键字时列出最近搜索, 点击直接搜', async () => {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(['vue', 'gin']))
    routeState.query = {}
    const wrapper = mountPage()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('最近搜索')
    const chip = wrapper.findAll('button').find(b => b.text() === 'vue')
    await chip.trigger('click')

    expect(routerMock.push).toHaveBeenCalledWith({ path: '/search', query: { keyword: 'vue' } })
  })

  it('在搜索页搜过的词会写进和弹窗共用的历史', async () => {
    routeState.query = { keyword: '并发' }
    mountPage()
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY))).toContain('并发'))
  })

  it('可以清空最近搜索', async () => {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(['vue']))
    routeState.query = {}
    const wrapper = mountPage()
    await wrapper.vm.$nextTick()

    await wrapper.findAll('button').find(b => b.text() === '清空').trigger('click')

    expect(wrapper.text()).not.toContain('最近搜索')
    expect(localStorage.getItem(SEARCH_HISTORY_KEY)).toBeNull()
  })

  it('没有结果时给出换词提示和回首页出口', async () => {
    api.searchArticlesPage.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    await wrapper.vm.$nextTick()

    const empty = wrapper.find('[data-empty="no-result"]')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain('换个关键字试试')
    expect(empty.find('a').exists()).toBe(true)
    // 有「没有找到相关文章」就够了, 再说一句「共找到 0 篇」是重复
    expect(wrapper.text()).not.toContain('共找到')
  })

  // 输入框里的词和地址栏是两份状态, 清空要两边一起清
  it('输入框有内容时可以一键清空', async () => {
    const wrapper = mountPage({ attachTo: document.body })
    await vi.waitFor(() => expect(wrapper.vm.keyword).toBe('并发'))

    const clear = wrapper.find('button[aria-label="清空搜索词"]')
    expect(clear.exists()).toBe(true)
    await clear.trigger('click')

    expect(wrapper.vm.input).toBe('')
    expect(routerMock.replace).toHaveBeenCalledWith({ path: '/search', query: {} })
    expect(wrapper.find('button[aria-label="清空搜索词"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
