import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import api from '@/api'
import { resetPopularTagsCache } from '@/composables/usePopularTags'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { useAppStore } from '@/store'
import { clearPosition, savePosition } from '@/utils/readingProgress'
import { addHistory, loadHistory, SEARCH_HISTORY_KEY } from '@/utils/searchHistory'

import SearchModal from './SearchModal.vue'

vi.mock('@/api', () => ({
  default: {
    searchArticles: vi.fn(),
    getTags: vi.fn(),
  },
}))

// 和真实接口一致: 标题、正文已由后端转义并插好 <mark>
const results = [
  { id: 1, title: '<mark>Go</mark> 并发模型', content: '<p>goroutine</p>' },
  { id: 2, title: '<mark>Go</mark> 内存 &amp; 模型', content: '<p>happens-before</p>' },
]

async function mountModal(base = '', { flagFirst = false } = {}) {
  const router = createRouter({
    history: createMemoryHistory(base),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/article/:id', component: { template: '<div />' } },
      { path: '/search', component: { template: '<div />' } },
    ],
  })
  const appStore = useAppStore()
  // 真实顺序: GlobalModal 先把 searchFlag 置 true, 再把弹窗挂进 DOM
  if (flagFirst) {
    appStore.setSearchFlag(true)
  }
  const wrapper = mount(SearchModal, {
    global: {
      plugins: [router],
      stubs: {
        UModal: {
          props: ['modelValue'],
          template: '<div v-if="modelValue"><slot /></div>',
        },
        RouterLink: {
          props: ['to'],
          template: '<a :href="to" @click.prevent><slot /></a>',
        },
      },
    },
  })
  if (!flagFirst) {
    appStore.setSearchFlag(true)
  }
  await wrapper.vm.$nextTick()
  return { wrapper, router }
}

async function search(wrapper) {
  // 每次返回新数组, 和真实接口一样
  api.searchArticles.mockResolvedValue({ code: 0, data: results.map(e => ({ ...e })) })
  wrapper.vm.keyword = 'Go'
  await wrapper.vm.handleSearch()
  await flushPromises()
}

describe('搜索弹窗', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetPopularTagsCache()
    clearReadHistory()
    localStorage.removeItem(SEARCH_HISTORY_KEY)
    api.searchArticles.mockReset()
    api.getTags.mockReset().mockResolvedValue({ code: 0, data: [] })
  })

  // 误输入的一个词可以单独删掉, 其他历史保留
  it('最近搜索的每条都能单独删除', async () => {
    addHistory('vue')
    addHistory('gin')
    const { wrapper } = await mountModal()
    await vi.waitFor(() => expect(wrapper.text()).toContain('最近搜索'))

    await wrapper.find('button[aria-label="删除搜索记录：gin"]').trigger('click')

    expect(wrapper.text()).not.toContain('gin')
    expect(wrapper.text()).toContain('vue')
    expect(loadHistory()).toEqual(['vue'])
  })

  // 第一次打开、没有历史的新访客也能有个起点
  it('空闲时列出热门标签, 点击进入对应标签页并关闭弹窗', async () => {
    api.getTags.mockResolvedValue({
      code: 0,
      data: [
        { id: 1, name: 'Go', article_count: 3 },
        { id: 2, name: 'Vue', article_count: 9 },
        { id: 3, name: '空标签', article_count: 0 },
      ],
    })
    const { wrapper, router } = await mountModal()
    await vi.waitFor(() => expect(wrapper.find('[data-modal-popular-tags]').exists()).toBe(true))

    const chips = wrapper.findAll('[data-modal-popular-tags] button')
    expect(chips).toHaveLength(2)
    expect(chips[0].text()).toContain('Vue')
    expect(chips[1].text()).toContain('Go')

    await chips[0].trigger('click')
    await flushPromises()
    expect(useAppStore().searchFlag).toBe(false)
    expect(router.currentRoute.value.path).toContain('/tags/2')
  })

  // 搜出来的结果也标出读过的, 和列表卡片保持一致
  it('搜索结果标出读过的文章', async () => {
    recordReadHistory({ id: 1, title: 'Go 并发模型' })
    const { wrapper } = await mountModal()
    await search(wrapper)

    const options = wrapper.findAll('[role="option"]')
    expect(options[0].text()).toContain('已读')
    expect(options[1].text()).not.toContain('已读')
  })

  // 中文输入法组词时 v-model 跟着拼音变, 半截词不发请求, 选完字再搜
  it('输入法组词期间不发搜索, 选完字再搜', async () => {
    const { wrapper } = await mountModal()
    const input = wrapper.find('input[role="combobox"]')
    // 前面的用例可能留下未触发的防抖搜索, 先等掉再清调用记录
    await new Promise(resolve => setTimeout(resolve, 350))
    api.searchArticles.mockClear()

    input.element.dispatchEvent(new Event('compositionstart'))
    await input.setValue('并发')
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(api.searchArticles).not.toHaveBeenCalled()

    input.element.dispatchEvent(new Event('compositionend'))
    await vi.waitFor(() => expect(api.searchArticles).toHaveBeenCalledWith({ keyword: '并发' }))
  })

  // 读到一半的搜索结果也显示进度
  it('读到一半的结果显示阅读进度', async () => {
    recordReadHistory({ id: 1, title: 'Go 并发模型' })
    savePosition(1, 42)
    const { wrapper } = await mountModal()
    await search(wrapper)

    expect(wrapper.findAll('[role="option"]')[0].text()).toContain('读到 42%')
    clearPosition(1)
  })

  // 回归: GlobalModal 先把 flag 置 true 再挂载弹窗, 首次打开时 watch 还不存在,
  // 没有 immediate 就永远不拉热门标签
  it('挂载时 flag 已经为 true 的第一次打开也会拉热门标签', async () => {
    api.getTags.mockResolvedValue({
      code: 0,
      data: [{ id: 1, name: 'Go', article_count: 3 }],
    })
    const { wrapper } = await mountModal('', { flagFirst: true })
    await vi.waitFor(() => expect(wrapper.find('[data-modal-popular-tags]').exists()).toBe(true))
    expect(wrapper.findAll('[data-modal-popular-tags] button')).toHaveLength(1)
  })

  // 失败时不能把上一次的结果留在新关键词下面, 也不能显示成「找不到」
  it('搜索失败显示失败提示, 重试后恢复', async () => {
    const { wrapper } = await mountModal()
    await search(wrapper)
    expect(wrapper.findAll('#article-search-results li')).toHaveLength(2)

    api.searchArticles.mockRejectedValue(new Error('boom'))
    wrapper.vm.keyword = 'Vue'
    await wrapper.vm.handleSearch()
    await flushPromises()

    expect(wrapper.text()).toContain('搜索失败')
    expect(wrapper.text()).not.toContain('找不到')
    expect(wrapper.findAll('#article-search-results li')).toHaveLength(0)

    api.searchArticles.mockResolvedValue({ code: 0, data: results.map(e => ({ ...e })) })
    const retry = wrapper.findAll('button').find(b => b.text() === '重试')
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('#article-search-results li')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('搜索失败')
  })

  // 关闭再打开时, 上一次的失败提示 / 在途请求都属于上一次打开
  it('关闭后重新打开不显示上一次的搜索失败', async () => {
    const { wrapper } = await mountModal()
    const appStore = useAppStore()

    api.searchArticles.mockRejectedValue(new Error('boom'))
    wrapper.vm.keyword = 'Vue'
    await wrapper.vm.handleSearch()
    await flushPromises()
    expect(wrapper.text()).toContain('搜索失败')

    appStore.setSearchFlag(false)
    await wrapper.vm.$nextTick()
    appStore.setSearchFlag(true)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain('搜索失败')
    expect(wrapper.findAll('button').find(b => b.text() === '重试')).toBeUndefined()
  })

  // 回归: 输入框不在 form 里, 回车只在有选中项时才有反应; 其余时候按了没反应
  it('没有选中项时回车跳到搜索页', async () => {
    const { wrapper, router } = await mountModal()
    await wrapper.find('input').setValue('Go')
    await flushPromises()

    await wrapper.find('input').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/search')
    expect(router.currentRoute.value.query.keyword).toBe('Go')
    expect(useAppStore().searchFlag).toBe(false)
  })

  it('关闭时在途的搜索请求不会写进重新打开的弹窗', async () => {
    const { wrapper } = await mountModal()
    const appStore = useAppStore()

    let resolveSearch
    api.searchArticles.mockReturnValue(new Promise((resolve) => {
      resolveSearch = resolve
    }))
    wrapper.vm.keyword = 'Go'
    wrapper.vm.handleSearch()
    await wrapper.vm.$nextTick()

    appStore.setSearchFlag(false)
    await wrapper.vm.$nextTick()
    appStore.setSearchFlag(true)
    await wrapper.vm.$nextTick()

    resolveSearch({ code: 0, data: results.map(e => ({ ...e })) })
    await flushPromises()

    expect(wrapper.findAll('#article-search-results li')).toHaveLength(0)
  })

  it('搜索结果高亮关键字, 并渲染正文摘要', async () => {
    const { wrapper } = await mountModal()
    await search(wrapper)

    const mark = wrapper.find('mark')
    expect(mark.exists()).toBe(true)
    expect(mark.text()).toBe('Go')
    expect(wrapper.text()).toContain('goroutine')
  })

  it('后端已高亮的标题不再二次转义, 不会露出 <mark> 字面量', async () => {
    const { wrapper } = await mountModal()
    await search(wrapper)

    expect(wrapper.findAll('mark')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('<mark>')
    expect(wrapper.text()).not.toContain('&amp;')
    expect(wrapper.text()).toContain('Go 内存 & 模型')
  })

  it('点摘要也能进文章, 进之前关掉弹窗', async () => {
    const { wrapper, router } = await mountModal()
    await search(wrapper)

    const option = wrapper.findAll('li[role="option"]')[0]
    // 标题和摘要都在同一个选项里, 不用精确点标题
    expect(option.text()).toContain('goroutine')

    await option.trigger('click')
    await flushPromises()
    expect(wrapper.vm.searchFlag).toBe(false)
    expect(router.currentRoute.value.path).toBe('/article/1')
  })

  // 选项改成 role=option 后不再是链接, Ctrl / Cmd+点击仍要能新标签打开
  it('按 Ctrl+点击时在新标签打开, 弹窗不关', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { wrapper } = await mountModal()
    await search(wrapper)

    await wrapper.findAll('li[role="option"]')[0].trigger('click', { ctrlKey: true })

    expect(openSpy).toHaveBeenCalledWith('/article/1', '_blank', 'noopener,noreferrer')
    expect(wrapper.vm.searchFlag).toBe(true)
    openSpy.mockRestore()
  })

  it('输入法组词时方向键和回车不抢事件', async () => {
    const { wrapper, router } = await mountModal()
    await search(wrapper)
    const input = wrapper.find('input')

    // 组词中的方向键是选候选词, 不能变成移动搜索结果
    await input.trigger('keydown', { key: 'ArrowDown', isComposing: true })
    // 部分浏览器组词时 keyCode 固定为 229
    await input.trigger('keydown', { key: 'ArrowDown', keyCode: 229 })
    expect(wrapper.vm.activeIndex).toBe(-1)

    // 组词回车的语义是上屏, 不能打开文章
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('方向键循环选中结果, 并高亮当前行', async () => {
    const { wrapper } = await mountModal()
    await search(wrapper)
    const input = wrapper.find('input')

    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.vm.activeIndex).toBe(0)
    expect(input.attributes('aria-activedescendant')).toBe('article-search-option-0')
    expect(wrapper.findAll('li')[0].classes()).toContain('bg-surface-soft')
    expect(wrapper.findAll('li')[0].attributes('aria-selected')).toBe('true')
    expect(wrapper.findAll('li')[1].attributes('aria-selected')).toBe('false')

    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.vm.activeIndex).toBe(1)

    // 到底再按 ↓ 回到第一条
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.vm.activeIndex).toBe(0)

    // 选中第一条时按 ↑ 绕到最后一条
    await input.trigger('keydown', { key: 'ArrowUp' })
    expect(wrapper.vm.activeIndex).toBe(1)
  })

  it('回车打开选中的文章并关闭弹窗', async () => {
    const { wrapper, router } = await mountModal()
    await search(wrapper)
    const input = wrapper.find('input')

    // 没选中时回车去搜索页, 选中后回车才直接打开这篇文章
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/article/2')
    expect(wrapper.vm.searchFlag).toBe(false)
  })

  it('没有结果时方向键和回车都不报错', async () => {
    const { wrapper, router } = await mountModal()
    api.searchArticles.mockResolvedValue({ code: 0, data: [] })
    wrapper.vm.keyword = 'nothing'
    await wrapper.vm.handleSearch()
    const input = wrapper.find('input')

    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowUp' })
    expect(wrapper.vm.activeIndex).toBe(-1)
    expect(wrapper.text()).toContain('找不到您查询的内容')

    // 没有结果可打开时, 回车带着关键词去搜索页, 不是静默无反应也不报错
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/search')
  })

  // 找不到时只有一行字, 和独立搜索页的空状态不一致
  it('没有结果时给出图标和换词提示', async () => {
    const { wrapper } = await mountModal()
    api.searchArticles.mockResolvedValue({ code: 0, data: [] })
    wrapper.vm.keyword = 'nothing'
    await wrapper.vm.handleSearch()
    await flushPromises()

    const empty = wrapper.find('[data-empty="modal-no-result"]')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain('换个关键字试试')
    expect(empty.find('[class*="file-search"]').exists()).toBe(true)
  })

  it('输入框限制 100 字, 首尾空白不算内容', async () => {
    const { wrapper } = await mountModal()
    expect(wrapper.find('input').attributes('maxlength')).toBe('100')

    api.searchArticles.mockResolvedValue({ code: 0, data: results.map(e => ({ ...e })) })
    wrapper.vm.keyword = '  Go  '
    await wrapper.vm.handleSearch()
    await flushPromises()

    expect(api.searchArticles).toHaveBeenCalledWith({ keyword: 'Go' })
  })

  it('只敲空格不发请求, 也不显示找不到', async () => {
    const { wrapper } = await mountModal()
    api.searchArticles.mockClear()

    wrapper.vm.keyword = '   '
    await wrapper.vm.handleSearch()
    await wrapper.vm.$nextTick()

    expect(api.searchArticles).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('找不到')
  })

  // 第一次打开、还没有最近搜索时, 结果区原来是一整块 420px 的空白
  it('没有历史词时显示搜索提示和键盘用法', async () => {
    localStorage.clear()
    const { wrapper } = await mountModal()

    const hint = wrapper.find('[data-empty="search-hint"]')
    expect(hint.exists()).toBe(true)
    expect(hint.text()).toContain('输入关键字搜索站内文章')
    expect(hint.text()).toContain('Enter')
    expect(hint.find('[class*="magnify"]').exists()).toBe(true)
  })

  it('请求还没回来时显示搜索中, 不提前说找不到', async () => {
    const { wrapper } = await mountModal()
    let resolveSearch
    api.searchArticles.mockReturnValue(new Promise((resolve) => {
      resolveSearch = resolve
    }))
    wrapper.vm.keyword = 'Go'

    const pending = wrapper.vm.handleSearch()
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('搜索中')
    expect(wrapper.text()).not.toContain('找不到')

    resolveSearch({ code: 0, data: results.map(e => ({ ...e })) })
    await pending
    await flushPromises()

    expect(wrapper.text()).not.toContain('搜索中')
    expect(wrapper.text()).toContain('Go 并发模型')
  })

  it('结果更新后清掉旧的键盘选中', async () => {
    const { wrapper } = await mountModal()
    await search(wrapper)
    await wrapper.find('input').trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.vm.activeIndex).toBe(0)

    wrapper.vm.keyword = 'Go 内存'
    await search(wrapper)
    expect(wrapper.vm.activeIndex).toBe(-1)
  })

  // 换关键词后在 300ms 防抖 / 请求返回前, 旧结果不能继续挂在新关键词下面,
  // 也不能被回车打开 (会跳到上一个关键词的文章, 搜索历史还记成新词)
  it('换关键词后旧结果立即失效, 回车不会打开旧文章', async () => {
    const { wrapper, router } = await mountModal()
    await search(wrapper)
    const input = wrapper.find('input')
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.vm.activeIndex).toBe(0)

    let resolveSearch
    api.searchArticles.mockReturnValue(new Promise((resolve) => {
      resolveSearch = resolve
    }))
    wrapper.vm.keyword = 'Vue'
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('#article-search-results li')).toHaveLength(0)
    expect(wrapper.text()).toContain('搜索中')
    expect(wrapper.text()).not.toContain('找不到')

    // 回车只会带着新关键词去搜索页, 不会打开旧结果里的文章
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/search')
    expect(router.currentRoute.value.query.keyword).toBe('Vue')
    expect(wrapper.vm.searchFlag).toBe(false)
    // 在途的旧关键词请求回来也不再影响: 弹窗已经关了
    resolveSearch({ code: 0, data: [{ id: 9, title: 'Vue 组合式 API', content: 'setup' }] })
    await flushPromises()
  })
})

// 回归: 关掉弹窗时不重置 keyword, 下次打开看到的还是上次的结果,
// 「最近搜索」除了第一次打开之外永远不会出现
it('重新打开时清掉上次的关键词, 显示最近搜索', async () => {
  localStorage.setItem('blog-search-history', JSON.stringify(['gin']))
  const { wrapper } = await mountModal()
  wrapper.vm.keyword = 'Go'
  await search(wrapper)

  useAppStore().setSearchFlag(false)
  await wrapper.vm.$nextTick()
  useAppStore().setSearchFlag(true)
  await wrapper.vm.$nextTick()

  expect(wrapper.vm.keyword).toBe('')
  expect(wrapper.vm.articleList).toEqual([])
  expect(wrapper.text()).toContain('最近搜索')
})

describe('搜索历史', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    api.searchArticles.mockReset()
  })

  it('打开过的文章才记进历史; 只打字不记', async () => {
    const { wrapper } = await mountModal()
    await search(wrapper)
    expect(localStorage.getItem('blog-search-history')).toBeNull()

    await wrapper.findAll('li[role="option"]')[0].trigger('click')
    expect(JSON.parse(localStorage.getItem('blog-search-history'))).toEqual(['Go'])
  })

  // 回归: 选项里原来套了一个 RouterLink, 读屏会念成「选项 > 链接」两层,
  // axe 报 nested-interactive; 点击改由选项自己处理
  it('结果选项里没有嵌套的可交互元素', async () => {
    const { wrapper } = await mountModal()
    await search(wrapper)

    const options = wrapper.findAll('li[role="option"]')
    expect(options.length).toBeGreaterThan(0)
    expect(wrapper.findAll('li[role="option"] a, li[role="option"] button')).toHaveLength(0)
  })

  it('输入框为空时列出最近搜过的词, 点一下就填回去', async () => {
    localStorage.setItem('blog-search-history', JSON.stringify(['gin', 'vue']))
    const { wrapper } = await mountModal()
    expect(wrapper.text()).toContain('最近搜索')

    await wrapper.findAll('button').find(b => b.text() === 'gin').trigger('click')
    expect(wrapper.vm.keyword).toBe('gin')
  })

  it('清空按钮把历史一起清掉', async () => {
    localStorage.setItem('blog-search-history', JSON.stringify(['gin']))
    const { wrapper } = await mountModal()
    await wrapper.findAll('button').find(b => b.text() === '清空').trigger('click')
    expect(localStorage.getItem('blog-search-history')).toBeNull()
    expect(wrapper.text()).not.toContain('最近搜索')
  })

  // 演示站部署在子路径 + hash 路由: 新标签打开要走 router.resolve 带上前缀
  it('子路径部署下 Ctrl+点击打开带 base 的地址', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { wrapper } = await mountModal('/gin-vue-blog/')
    await search(wrapper)

    await wrapper.findAll('li[role="option"]')[0].trigger('click', { ctrlKey: true })

    expect(openSpy).toHaveBeenCalledWith('/gin-vue-blog/article/1', '_blank', 'noopener,noreferrer')
    openSpy.mockRestore()
  })
})
