import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAuthStore } from '@/store'
import { useUserStore } from '@/store/modules/user'
import { bumpSessionEpoch } from '@/utils/session'

vi.mock('@/api', () => ({
  default: { getUserInfo: vi.fn() },
}))

const user = { id: 1, nickname: '管理员', avatar: '', intro: '', website: '' }

describe('useUserStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    api.getUserInfo.mockResolvedValue({ code: 0, data: { ...user } })
  })

  // 顶栏 / 首页头像 32~64px, 本地头像不必下载原图
  it('头像本地地址走缩略图, gif 保留原图', () => {
    const store = useUserStore()
    store.userInfo = { ...user, avatar: 'public/uploaded/me.png' }
    expect(store.avatar).toBe('/api/thumb?name=me.png&w=160')
    store.userInfo = { ...user, avatar: 'public/uploaded/me.gif' }
    expect(store.avatar).toBe('/public/uploaded/me.gif')
  })

  it('正常拉取时写入用户信息', async () => {
    useAuthStore().setLoggedIn()
    const store = useUserStore()

    const info = await store.getUserInfo()

    expect(info.id).toBe(1)
    expect(store.nickname).toBe('管理员')
  })

  it('退出登录后晚到的资料不写入, 返回 null', async () => {
    useAuthStore().setLoggedIn()
    const store = useUserStore()
    let resolve
    api.getUserInfo.mockImplementation(() => new Promise((r) => {
      resolve = r
    }))

    const pending = store.getUserInfo()
    bumpSessionEpoch() // 退出 / 换账号
    resolve({ code: 0, data: { ...user, nickname: '旧账号' } })

    expect(await pending).toBeNull()
    expect(store.userInfo.nickname).toBe('')
  })

  // 旧账号的资料晚回来覆盖新账号, isSelf 会判断错人, 管理页可能把自己禁用
  it('换账号后旧账号的资料不覆盖新账号', async () => {
    useAuthStore().setLoggedIn()
    const store = useUserStore()
    let resolveOld
    api.getUserInfo.mockImplementationOnce(() => new Promise((r) => {
      resolveOld = r
    }))
    const oldRequest = store.getUserInfo()

    bumpSessionEpoch()
    useAuthStore().setLoggedIn() // 新会话
    store.userInfo = { ...user, id: 2, nickname: '新账号' }
    resolveOld({ code: 0, data: { ...user, nickname: '旧账号' } })
    await oldRequest

    expect(store.userInfo.id).toBe(2)
    expect(store.nickname).toBe('新账号')
  })
})
