import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { useUserStore } from '@/store'

import CommentsPage from './Comments.vue'

const routeState = vi.hoisted(() => ({ query: {} }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => ({ replace: vi.fn() }),
}))

vi.mock('@/api', () => ({
  default: { getMyComments: vi.fn(), deleteMyComment: vi.fn() },
}))

function mountPage() {
  return mount(CommentsPage, {
    global: {
      stubs: {
        BannerPage: { template: '<div><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        UEmpty: { props: ['title'], template: '<p>{{ title }}</p>' },
      },
    },
  })
}

function login() {
  const userStore = useUserStore()
  userStore.userInfo = { ...userStore.userInfo, id: 1 }
  userStore.loggedIn = true
}

describe('我的评论页', () => {
  beforeEach(() => {
    routeState.query = {}
    setActivePinia(createPinia())
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    api.getMyComments.mockReset().mockResolvedValue({
      code: 0,
      data: {
        page_data: [
          { id: 8, content: '我的回复', created_at: '2026-09-02T00:00:00Z', parent_id: 3, topic_id: 5, article_title: '文章标题' },
          { id: 7, content: '我的评论', created_at: '2026-09-01T00:00:00Z', parent_id: 0, topic_id: 5, article_title: '另一篇' },
        ],
        total: 2,
      },
    })
  })

  it('未登录时提示去登录, 不请求接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(api.getMyComments).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('登录后才能查看我的评论')
  })

  // 回归: 强刷带 ?page=2 时, 资料晚一步回来 ('' → 真实 id) 曾被当成换账号,
  // 把页码打回第 1 页, 用户直接落在第一页
  it('强刷时资料晚到, 不把地址栏的页码冲掉', async () => {
    routeState.query = { page: '2' }
    api.getMyComments.mockResolvedValue({
      code: 0,
      data: {
        page_data: [
          { id: 3, content: '第二页的评论', created_at: '2026-09-01T00:00:00Z', parent_id: 0, topic_id: 5, article_title: '标题' },
        ],
        total: 25,
      },
    })

    const wrapper = mountPage()
    // 首屏资料还没回来, 不请求; 资料到了才拉, 并保持地址栏里的页码
    login()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    expect(api.getMyComments).toHaveBeenCalledWith({ page_num: 2, page_size: 10 })
    expect(wrapper.vm.current).toBe(2)
  })

  it('列出我的评论, 链接直接定位到那条评论', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    expect(api.getMyComments).toHaveBeenCalledWith({ page_num: 1, page_size: 10 })
    expect(wrapper.text()).toContain('共 2 条评论')
    expect(wrapper.text()).toContain('文章标题')
    expect(wrapper.text()).toContain('我的回复')
    expect(wrapper.text()).toContain('回复')

    const links = wrapper.findAll('a').map(a => a.attributes('href'))
    expect(links).toContain('/article/5?comment=8')
    expect(links).toContain('/article/5?comment=7')
  })

  // 评论多了以后按文章标题 / 内容找自己的评论
  // 评论所在文章读过的, 在列表里直接标出来
  it('我的评论标出读过的文章', async () => {
    clearReadHistory()
    recordReadHistory({ id: 5, title: '文章标题' })
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    expect(wrapper.findAll('article').every(a => a.text().includes('已读'))).toBe(true)
    clearReadHistory()
  })

  it('按关键字搜索我的评论', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    wrapper.vm.searchInput = ' 标题 '
    wrapper.vm.handleSearch()

    await vi.waitFor(() => expect(api.getMyComments).toHaveBeenLastCalledWith({
      page_num: 1,
      page_size: 10,
      keyword: '标题',
    }))
  })

  it('搜索没有结果时提示, 清除后恢复全部', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    api.getMyComments.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    wrapper.vm.searchInput = '不存在的词'
    wrapper.vm.handleSearch()
    await vi.waitFor(() => expect(wrapper.text()).toContain('没有找到匹配的评论'))

    await wrapper.findAll('button').find(b => b.text() === '清除').trigger('click')
    await vi.waitFor(() => expect(api.getMyComments).toHaveBeenLastCalledWith({
      page_num: 1,
      page_size: 10,
    }))
  })

  it('没有评论时显示空状态', async () => {
    login()
    api.getMyComments.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.text()).toContain('还没有发表过评论')
  })

  it('接口失败显示重试, 重试成功后恢复列表', async () => {
    login()
    api.getMyComments.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))
    expect(wrapper.text()).toContain('加载失败')

    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.vm.list).toHaveLength(2)
  })

  // 删除自己的评论: 先就地确认, 确定后才发请求并刷新列表
  it('删除自己的评论需要二次确认', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    api.deleteMyComment.mockReset().mockResolvedValue({ code: 0 })

    await wrapper.findAll('button').find(b => b.text() === '删除').trigger('click')
    expect(api.deleteMyComment).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('确定删除')

    // 取消: 回到普通状态, 不发请求
    await wrapper.findAll('button').find(b => b.text() === '取消').trigger('click')
    expect(wrapper.vm.confirmingId).toBe(null)
    expect(api.deleteMyComment).not.toHaveBeenCalled()

    // 再点删除并确认
    await wrapper.findAll('button').find(b => b.text() === '删除').trigger('click')
    await wrapper.findAll('button').find(b => b.text() === '确定删除').trigger('click')

    await vi.waitFor(() => expect(api.deleteMyComment).toHaveBeenCalledWith(8))
    expect(window.$message.success).toHaveBeenCalled()
    // 成功后重新拉当前页, 总数与后续条目以服务端为准
    await vi.waitFor(() => expect(api.getMyComments.mock.calls.length).toBeGreaterThan(1))
  })
})
