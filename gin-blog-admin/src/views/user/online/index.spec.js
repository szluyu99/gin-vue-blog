import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useUserStore } from '@/store'
import OnlineUserPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getOnlineUsers: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    forceOfflineUser: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountPage() {
  return mount(OnlineUserPage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

describe('在线用户', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
  })

  // 曾经的 bug: 写的是 row.info.avatar / row.info.nickname, 没有可选链。
  // 在线数据是后端从 Redis 反序列化的 UserAuth, 没有 Preload("UserInfo"),
  // info 为空时列的 render 抛 TypeError, NDataTable 整张表都渲染不出来
  it('info 为空时列渲染不抛错', () => {
    const wrapper = mountPage()
    const columns = wrapper.vm.columns

    for (const row of [{ id: 1 }, { id: 1, info: null }, { id: 1, info: {} }]) {
      for (const col of columns) {
        if (typeof col.render === 'function') {
          expect(() => col.render(row)).not.toThrow()
        }
      }
    }
  })

  it('有 info 时展示昵称', () => {
    const wrapper = mountPage()
    const nickname = wrapper.vm.columns.find(e => e.key === 'nickname')

    expect(nickname.render({ id: 1, info: { nickname: '游客' } }).children).toBe('游客')
    // 缺昵称时退回「未知」而不是空白
    expect(nickname.render({ id: 1, info: {} }).children).toBe('未知')
  })

  // 后端明确拒绝强制下线自己, 列表里先把当前账号的按钮禁用掉
  it('当前登录账号那一行的下线按钮不可点', () => {
    const store = useUserStore()
    store.userInfo = { ...store.userInfo, id: 11 }
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')

    const selfButton = actions.render({ id: 8, user_info_id: 11 }).children.trigger()
    expect(selfButton.props.disabled).toBe(true)
    expect(selfButton.props.title).toBe('不能强制下线当前登录的账号')

    const otherButton = actions.render({ id: 9, user_info_id: 12 }).children.trigger()
    expect(otherButton.props.disabled).toBe(false)
  })

  // 确认框关掉后按钮仍可点, 在途时再确认一次会重复调用
  it('强制下线在途时重复确认只发一次请求', async () => {
    let resolve
    api.forceOfflineUser.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountPage()

    const first = wrapper.vm.handleForceOffline({ id: 9 })
    const second = wrapper.vm.handleForceOffline({ id: 9 })
    await wrapper.vm.$nextTick()

    expect(api.forceOfflineUser).toHaveBeenCalledTimes(1)
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')
    expect(actions.render({ id: 9 }).children.trigger().props.loading).toBe(true)

    resolve({ code: 0 })
    await Promise.all([first, second])
    expect(actions.render({ id: 9 }).children.trigger().props.loading).toBe(false)
  })
})
