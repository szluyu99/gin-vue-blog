import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useUserStore } from '@/store'

import CommentsPage from './Comments.vue'

const routeState = vi.hoisted(() => ({ query: {} }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => ({ replace: vi.fn() }),
}))

vi.mock('@/api', () => ({
  default: { getMyComments: vi.fn() },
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
})
