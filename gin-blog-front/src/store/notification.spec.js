import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useNotificationStore } from '@/store/notification'
import { useUserStore } from '@/store/user'

vi.mock('@/api', () => ({
  default: {
    getNotifications: vi.fn(),
    getUnreadNotificationCount: vi.fn(),
    readNotifications: vi.fn(),
  },
}))

const api = (await import('@/api')).default

const list = [
  { id: 1, is_read: false, content: 'a', article_id: 3 },
  { id: 2, is_read: false, content: 'b', article_id: 4 },
]

describe('useNotificationStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    // 通知接口都要带登录态, 未登录时 store 不该发请求
    useUserStore().setLoggedIn()
    api.getUnreadNotificationCount.mockResolvedValue({ code: 0, data: 2 })
    api.getNotifications.mockResolvedValue({ code: 0, data: { page_data: list.map(e => ({ ...e })), total: 2 } })
    api.readNotifications.mockResolvedValue({ code: 0, data: 1 })
  })

  it('拉取未读数与列表', async () => {
    const store = useNotificationStore()

    await store.fetchUnreadCount()
    expect(store.unreadCount).toBe(2)
    // 后台同步失败由页面自己的状态兜底, 不再叠加全局 toast
    expect(api.getUnreadNotificationCount).toHaveBeenCalledWith({ silent: true })

    await store.fetchList()
    expect(store.list).toHaveLength(2)
    expect(store.total).toBe(2)
    expect(store.loading).toBe(false)
    expect(api.getNotifications).toHaveBeenCalledWith({ page_num: 1, page_size: 10 }, { silent: true })
  })

  // 后端直接返回数字, 接口异常或返回非数字时不能让红点变成 NaN / undefined
  it('未读数拿到非数字时退回 0', async () => {
    const store = useNotificationStore()

    api.getUnreadNotificationCount.mockResolvedValue({ code: 0, data: null })
    await store.fetchUnreadCount()
    expect(store.unreadCount).toBe(0)

    api.getUnreadNotificationCount.mockRejectedValue(new Error('boom'))
    store.unreadCount = 5
    await store.fetchUnreadCount()
    expect(store.unreadCount).toBe(5)
  })

  it('列表接口失败时不抛出, loading 复位并标记失败', async () => {
    const store = useNotificationStore()
    await store.fetchList()
    expect(store.list).toHaveLength(2)

    api.getNotifications.mockRejectedValue(new Error('boom'))
    await store.fetchList()

    expect(store.list).toEqual([])
    expect(store.total).toBe(0)
    expect(store.loading).toBe(false)
    // 下拉里据此显示「加载失败 + 重试」, 而不是「还没有通知」或旧列表
    expect(store.listError).toBe(true)
  })

  it('重试成功后清掉失败状态', async () => {
    const store = useNotificationStore()
    api.getNotifications.mockRejectedValue(new Error('boom'))
    await store.fetchList()
    expect(store.listError).toBe(true)

    api.getNotifications.mockResolvedValue({ code: 0, data: { page_data: list.map(e => ({ ...e })), total: 2 } })
    await store.fetchList()

    expect(store.listError).toBe(false)
    expect(store.list).toHaveLength(2)
  })

  // 下拉的 mouseenter 和 focus 会连着发两次, 旧请求晚回来不能把新结果盖掉
  it('旧的失败晚回来不覆盖新的成功结果', async () => {
    const store = useNotificationStore()
    const pending = []
    api.getNotifications.mockReset().mockImplementation(() => new Promise((resolve, reject) => {
      pending.push({ resolve, reject })
    }))

    const first = store.fetchList()
    const second = store.fetchList()
    pending[1].resolve({ code: 0, data: { page_data: list.map(e => ({ ...e })), total: 2 } })
    await second
    pending[0].reject(new Error('boom'))
    await first

    expect(store.list).toHaveLength(2)
    expect(store.listError).toBe(false)
    expect(store.loading).toBe(false)
  })

  it('旧的成功晚回来不覆盖新的失败结果', async () => {
    const store = useNotificationStore()
    const pending = []
    api.getNotifications.mockReset().mockImplementation(() => new Promise((resolve, reject) => {
      pending.push({ resolve, reject })
    }))

    const first = store.fetchList()
    const second = store.fetchList()
    pending[1].reject(new Error('boom'))
    await second
    pending[0].resolve({ code: 0, data: { page_data: list.map(e => ({ ...e })), total: 2 } })
    await first

    expect(store.list).toEqual([])
    expect(store.listError).toBe(true)
    expect(store.loading).toBe(false)
  })

  it('标记单条已读: 本地置位并重新取未读数', async () => {
    const store = useNotificationStore()
    await store.fetchList()

    api.getUnreadNotificationCount.mockResolvedValue({ code: 0, data: 1 })
    await store.read([1])

    expect(api.readNotifications).toHaveBeenCalledWith([1])
    expect(store.list[0].is_read).toBe(true)
    expect(store.list[1].is_read).toBe(false)
    // 未读数从后端重新取, 而不是本地减: 别的标签页可能也读过
    expect(store.unreadCount).toBe(1)
  })

  it('ids 为空表示全部已读', async () => {
    const store = useNotificationStore()
    await store.fetchList()

    api.getUnreadNotificationCount.mockResolvedValue({ code: 0, data: 0 })
    await store.read()

    expect(api.readNotifications).toHaveBeenCalledWith([])
    expect(store.list.every(e => e.is_read)).toBe(true)
    expect(store.unreadCount).toBe(0)
  })

  // 标记失败不能返回成功: 页面据此决定要不要把条目在本地说成已读
  it('标记失败返回 false 且不改本地状态', async () => {
    const store = useNotificationStore()
    await store.fetchList()

    api.readNotifications.mockRejectedValue(new Error('boom'))
    const ok = await store.read([1])

    expect(ok).toBe(false)
    expect(store.list[0].is_read).toBe(false)
    expect(store.reading).toBe(false)
  })

  // 退出登录要连列表一起清掉, 否则下一个人登录会先看到上一个人的通知
  it('reset 清空未读数与列表', async () => {
    const store = useNotificationStore()
    await store.fetchUnreadCount()
    await store.fetchList()

    store.reset()

    expect(store.unreadCount).toBe(0)
    expect(store.list).toEqual([])
    expect(store.total).toBe(0)
    expect(store.reading).toBe(false)
  })

  // 退出时还有在途的列表请求: 晚到的响应不能把上一个账号的通知写回来
  it('退出后晚到的列表响应被丢弃', async () => {
    const userStore = useUserStore()
    const store = useNotificationStore()
    let resolve
    api.getNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))

    const pending = store.fetchList()
    store.reset()
    userStore.loggedIn = false
    resolve({ code: 0, data: { page_data: list.map(e => ({ ...e })), total: 2 } })
    await pending

    expect(store.list).toEqual([])
    expect(store.total).toBe(0)
  })

  // 在途的「标记已读」在退出后才回来: 不再发未读数请求 (否则拦截器把
  // 它当成未登录并弹出登录框), 也不往已清空的列表上写
  it('退出后晚到的标记请求不再改状态、不再拉未读数', async () => {
    const userStore = useUserStore()
    const store = useNotificationStore()
    await store.fetchList()
    let resolve
    api.readNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    api.getUnreadNotificationCount.mockClear()

    const pending = store.read([1])
    store.reset()
    userStore.loggedIn = false
    resolve({ code: 0, data: 1 })
    const ok = await pending

    expect(ok).toBe(false)
    expect(store.list).toEqual([])
    expect(api.getUnreadNotificationCount).not.toHaveBeenCalled()
    expect(store.reading).toBe(false)
  })

  // 回归: 旧会话的「全部已读」还挂在 12 秒超时里时退出再登录。新会话点
  // 「全部已读」不能复用旧 Promise —— 它回来时会被代际校验丢弃, 按钮看着
  // 能点却毫无反应。reset 要清掉在途记录, 新会话重新发请求
  it('reset 后在途的标记请求不会被新会话复用', async () => {
    const store = useNotificationStore()
    let resolveOld
    api.readNotifications.mockReset()
      .mockImplementationOnce(() => new Promise((r) => {
        resolveOld = r
      }))
      .mockResolvedValue({ code: 0, data: 1 })

    const old = store.read([])
    store.reset()
    useUserStore().setLoggedIn()

    const fresh = store.read([])
    expect(api.readNotifications).toHaveBeenCalledTimes(2)
    await expect(fresh).resolves.toBe(true)

    // 旧请求晚到: 结果被丢弃, 也不能删掉新请求那条在途记录
    resolveOld({ code: 0, data: 1 })
    await expect(old).resolves.toBe(false)
    expect(api.readNotifications).toHaveBeenCalledTimes(2)
    expect(store.reading).toBe(false)
  })

  it('未登录时不发未读数请求', async () => {
    const userStore = useUserStore()
    const store = useNotificationStore()
    userStore.loggedIn = false
    api.getUnreadNotificationCount.mockClear()

    await store.fetchUnreadCount()

    expect(api.getUnreadNotificationCount).not.toHaveBeenCalled()
  })

  // 回归: 连点「全部标为已读」以前会发出多条一样的请求
  it('同一批标记请求在途时重复调用只发一次', async () => {
    const store = useNotificationStore()
    await store.fetchList()

    let resolve
    api.readNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const first = store.read()
    const second = store.read()

    expect(api.readNotifications).toHaveBeenCalledTimes(1)
    expect(store.reading).toBe(true)

    resolve({ code: 0, data: 2 })
    await Promise.all([first, second])

    expect(store.reading).toBe(false)
    expect(store.list.every(e => e.is_read)).toBe(true)
  })

  // 后到的调用不能直接拿到 false: 页面会把 false 当成「标记失败」,
  // 于是同一批已读在另一个入口不置位
  it('同一批标记请求在途时, 两个调用等到同一个成功结果', async () => {
    const store = useNotificationStore()
    await store.fetchList()

    let resolve
    api.readNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const first = store.read()
    const second = store.read()
    resolve({ code: 0, data: 2 })

    expect(await first).toBe(true)
    expect(await second).toBe(true)
  })

  // 连点「全部已读」和打开下拉会连着刷新未读数, 旧数字晚回来不能盖掉新的
  it('旧的未读数响应晚回来不覆盖新数字', async () => {
    const store = useNotificationStore()
    const resolvers = []
    api.getUnreadNotificationCount.mockReset().mockImplementation(() => new Promise((r) => {
      resolvers.push(r)
    }))

    const first = store.fetchUnreadCount()
    const second = store.fetchUnreadCount()
    resolvers[1]({ code: 0, data: 3 })
    await second
    resolvers[0]({ code: 0, data: 9 })
    await first

    expect(store.unreadCount).toBe(3)
  })

  // 标记成功后的未读数校准失败: 红点也要立刻消失, 不能停在上一次的数字
  it('全部已读成功但未读数刷新失败时, 未读数先归零', async () => {
    const store = useNotificationStore()
    await store.fetchList()
    store.unreadCount = 2
    api.getUnreadNotificationCount.mockRejectedValue(new Error('boom'))

    const ok = await store.read()

    expect(ok).toBe(true)
    expect(store.unreadCount).toBe(0)
    expect(store.list.every(e => e.is_read)).toBe(true)
  })

  // 下拉列表里见过的未读条目被标记后, 未读数刷新失败也要先本地减一
  it('标记下拉里已有的未读通知后, 未读数先本地减一', async () => {
    const store = useNotificationStore()
    await store.fetchList()
    store.unreadCount = 2
    api.getUnreadNotificationCount.mockRejectedValue(new Error('boom'))

    const ok = await store.read([1])

    expect(ok).toBe(true)
    expect(store.unreadCount).toBe(1)
    expect(store.list[0].is_read).toBe(true)
    expect(store.list[1].is_read).toBe(false)
  })

  // 通知页翻到第 N 页标记的通知不在下拉的 10 条里, 本地也要先减一
  it('标记下拉列表里没有的通知时, 未读数先本地减一', async () => {
    const store = useNotificationStore()
    await store.fetchList()
    store.unreadCount = 3
    api.getUnreadNotificationCount.mockRejectedValue(new Error('boom'))

    const ok = await store.read([99])

    expect(ok).toBe(true)
    expect(store.unreadCount).toBe(2)
  })

  it('不同 id 的标记请求可以同时进行', async () => {
    const store = useNotificationStore()
    await store.fetchList()

    const resolvers = []
    api.readNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolvers.push(r)
    }))
    const first = store.read([1])
    const second = store.read([2])

    expect(api.readNotifications).toHaveBeenCalledTimes(2)
    expect(api.readNotifications).toHaveBeenNthCalledWith(1, [1])
    expect(api.readNotifications).toHaveBeenNthCalledWith(2, [2])

    resolvers.forEach(r => r({ code: 0, data: 2 }))
    await Promise.all([first, second])
  })
})
