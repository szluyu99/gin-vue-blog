import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { useUserStore } from '@/store'

import LikesPage from './Likes.vue'

const routeState = vi.hoisted(() => ({ query: {} }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => ({ replace: vi.fn() }),
}))

vi.mock('@/api', () => ({
  default: { getLikedArticles: vi.fn(), saveLikeArticle: vi.fn() },
}))

function mountPage() {
  return mount(LikesPage, {
    global: {
      stubs: {
        BannerPage: { template: '<div><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        UEmpty: { props: ['title'], template: '<p>{{ title }}</p>' },
      },
    },
  })
}

function login(id = 1) {
  const userStore = useUserStore()
  userStore.userInfo = { ...userStore.userInfo, id }
  userStore.loggedIn = true
}

describe('我赞过的文章页', () => {
  beforeEach(() => {
    routeState.query = {}
    setActivePinia(createPinia())
    api.saveLikeArticle.mockReset().mockResolvedValue({ code: 0 })
    api.getLikedArticles.mockReset().mockResolvedValue({
      code: 0,
      data: {
        page_data: [
          { id: 2, title: '第二篇', created_at: '2026-09-02T00:00:00Z' },
          { id: 1, title: '第一篇', created_at: '2026-09-01T00:00:00Z' },
        ],
        total: 2,
        page_num: 1,
        page_size: 20,
      },
    })
  })

  // 未登录不该拿着空 token 去请求, 直接给登录入口
  it('未登录时提示登录, 不发请求', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(api.getLikedArticles).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('登录后查看赞过的文章')
  })

  it('登录后列出赞过的文章并链到详情', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    expect(api.getLikedArticles).toHaveBeenCalledWith({ page_num: 1, page_size: 20 })
    expect(wrapper.text()).toContain('第二篇')
    expect(wrapper.text()).toContain('2026-09-02')
    expect(wrapper.find('a[href="/article/2"]').exists()).toBe(true)
  })

  // 不想赞了可以直接在列表里取消
  it('可以在列表里取消点赞', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    window.$message = { success: vi.fn() }

    await wrapper.find('button[aria-label="取消点赞：第二篇"]').trigger('click')

    await vi.waitFor(() => expect(wrapper.find('a[href="/article/2"]').exists()).toBe(false))
    expect(api.saveLikeArticle).toHaveBeenCalledWith(2)
    expect(wrapper.vm.list).toHaveLength(1)
    expect(window.$message.success).toHaveBeenCalledWith('已取消点赞')
    delete window.$message
  })

  // 赞过的文章里也标出读过的, 找回来重读时心里有数
  it('赞过的文章标出已读', async () => {
    clearReadHistory()
    recordReadHistory({ id: 2, title: '第二篇' })
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    const items = wrapper.findAll('li')
    const readItem = items.find(li => li.text().includes('第二篇'))
    const unreadItem = items.find(li => li.text().includes('第一篇'))
    expect(readItem.text()).toContain('已读')
    expect(unreadItem.text()).not.toContain('已读')
    clearReadHistory()
  })

  it('没有赞过文章时给空状态', async () => {
    login()
    api.getLikedArticles.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.text()).toContain('还没有赞过的文章')
  })

  it('接口失败时显示重试, 重试成功后恢复', async () => {
    login()
    api.getLikedArticles.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))
    expect(wrapper.text()).toContain('点赞列表没加载出来')

    await wrapper.vm.getLiked()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    expect(wrapper.vm.loadError).toBe(false)
  })

  // 强刷时 loggedIn 先恢复、资料晚一步回来 ('' → 真实 id), 不是换账号
  it('资料晚到不重复请求第一页', async () => {
    const userStore = useUserStore()
    userStore.loggedIn = true
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getLikedArticles).toHaveBeenCalledTimes(1))

    login(1)
    await wrapper.vm.$nextTick()
    expect(api.getLikedArticles).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.list).toHaveLength(2)
  })

  it('换账号后清空上一个账号的列表并重拉', async () => {
    login(1)
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    login(2)
    await vi.waitFor(() => expect(api.getLikedArticles).toHaveBeenCalledTimes(2))
    expect(wrapper.vm.list).toHaveLength(2)
  })
})
