import { createPinia, setActivePinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp } from 'vue'
import { useUserStore } from '@/store/user'

// store 里的 action 会调后端接口, 这里替换成假实现
vi.mock('@/api', () => ({
  default: {
    getUser: vi.fn(),
    logout: vi.fn(),
  },
}))

const api = (await import('@/api')).default

describe('useUserStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('登录标记在 resetLoginState 后恢复初始状态', () => {
    const store = useUserStore()
    expect(store.loggedIn).toBe(false)

    store.setLoggedIn()
    expect(store.loggedIn).toBe(true)

    store.resetLoginState()
    expect(store.loggedIn).toBe(false)
  })

  // 组件靠比较登录代际判断响应属于哪个会话。它必须随登录 / 退出单调变化,
  // 而且要能触发依赖它的 computed: 以前是读模块变量的 getter, computed 没有
  // 响应式依赖, 第一次取值后就再也不变, 比较永远相等, 等于没有保护
  it('登录代际随登录和退出自增, 并且是响应式的', async () => {
    api.logout.mockResolvedValue({ code: 0 })
    const store = useUserStore()
    const seen = computed(() => store.authEpoch)
    const before = seen.value

    store.setLoggedIn()
    expect(seen.value).toBeGreaterThan(before)
    const afterLogin = seen.value

    store.resetLoginState()
    expect(seen.value).toBeGreaterThan(afterLogin)
    const afterReset = seen.value

    store.setLoggedIn()
    expect(seen.value).toBeGreaterThan(afterReset)
    const beforeLogout = seen.value

    await store.logout()
    expect(seen.value).toBeGreaterThan(beforeLogout)
  })

  it('未登录时 getUserInfo 直接返回, 不发请求', async () => {
    const store = useUserStore()
    await store.getUserInfo()
    expect(api.getUser).not.toHaveBeenCalled()
  })

  it('getUserInfo 把后端字段映射成前端 userInfo', async () => {
    api.getUser.mockResolvedValue({
      code: 0,
      data: {
        id: 1,
        nickname: '阵雨',
        avatar: 'public/uploaded/a.png',
        website: 'https://example.com',
        intro: '简介',
        email: 'a@qq.com',
        article_like_set: ['1', '2'],
        comment_like_set: ['3'],
      },
    })

    const store = useUserStore()
    store.setLoggedIn()
    await store.getUserInfo()

    expect(store.nickname).toBe('阵雨')
    // 头像存原始相对路径, 拼后端地址是展示时才做的事:
    // 存绝对 URL 会被个人中心当表单初值写回库
    expect(store.avatar).toBe('public/uploaded/a.png')
    // 点赞集合从字符串转成数字, 便于前端 includes 判断
    expect(store.articleLikeSet).toEqual([1, 2])
    expect(store.commentLikeSet).toEqual([3])
  })

  // 保存成功后的资料刷新失败不该再弹错误 (保存已经成功)
  it('getUserInfo 可以把 silent 透传给接口', async () => {
    api.getUser.mockResolvedValue({
      code: 0,
      data: { id: 1, article_like_set: [], comment_like_set: [] },
    })
    const store = useUserStore()
    store.setLoggedIn()

    await store.getUserInfo({ silent: true })

    expect(api.getUser).toHaveBeenCalledWith({ silent: true })
  })

  it('后端头像为空时 avatar 退回默认图', async () => {
    api.getUser.mockResolvedValue({
      code: 0,
      data: {
        id: 1,
        nickname: '阵雨',
        avatar: '',
        website: '',
        intro: '',
        email: '',
        article_like_set: [],
        comment_like_set: [],
      },
    })

    const store = useUserStore()
    store.setLoggedIn()
    await store.getUserInfo()

    expect(store.avatar).toContain('/images/config/user_avatar.jpeg')
  })

  it('getUserInfo 遇到业务错误码时 reject', async () => {
    api.getUser.mockResolvedValue({ code: 1203, message: 'token 已过期' })

    const store = useUserStore()
    store.setLoggedIn()
    await expect(store.getUserInfo()).rejects.toMatchObject({ code: 1203 })
  })

  it('头像为空时回退到默认头像', async () => {
    api.getUser.mockResolvedValue({
      code: 0,
      data: { id: 1, nickname: 'x', avatar: '', article_like_set: [], comment_like_set: [] },
    })

    const store = useUserStore()
    store.setLoggedIn()
    await store.getUserInfo()
    expect(store.avatar).toContain('/images/config/user_avatar.jpeg')
  })

  it('articleLike / commentLike 是切换语义, 重复调用会取消', () => {
    const store = useUserStore()

    store.articleLike(10)
    expect(store.articleLikeSet).toEqual([10])
    store.articleLike(10)
    expect(store.articleLikeSet).toEqual([])

    store.commentLike(5)
    expect(store.commentLikeSet).toEqual([5])
    store.commentLike(5)
    expect(store.commentLikeSet).toEqual([])
  })

  it('底层点赞数组缺失时也能写入', () => {
    const store = useUserStore()
    // getter 在底层数组为空时会返回新建的 [], 写 getter 的话这次 push 会被丢掉
    store.userInfo.articleLikeSet = undefined
    store.userInfo.commentLikeSet = undefined

    store.articleLike(10)
    store.commentLike(5)

    expect(store.articleLikeSet).toEqual([10])
    expect(store.commentLikeSet).toEqual([5])
  })

  it('logout 会调接口并清空状态', async () => {
    api.logout.mockResolvedValue({ code: 0 })

    const store = useUserStore()
    store.setLoggedIn()
    await store.logout()

    expect(api.logout).toHaveBeenCalledTimes(1)
    expect(store.loggedIn).toBe(false)
  })

  // 回归: 头部和移动端侧边栏都能退出, 连点会发两次 logout
  it('退出请求在途时重复调用只发一次', async () => {
    let resolve
    api.logout.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))

    const store = useUserStore()
    store.setLoggedIn()
    const first = store.logout()
    const second = store.logout()

    expect(api.logout).toHaveBeenCalledTimes(1)

    resolve({ code: 0 })
    await Promise.all([first, second])
    expect(store.loggedIn).toBe(false)
    // 第二次没有真正执行, 调用方据此不再弹成功提示
    expect(await second).toBe(false)
  })

  // 回归: 浏览器禁用站点数据时 window.localStorage 的 getter 直接抛 SecurityError。
  // persistedstate 默认在创建 store 时就取这个属性 (取值不在插件的 try/catch 里),
  // App.vue setup 里的 useUserStore() 跟着抛错, 整站白屏。user store 必须显式传
  // 容错 storage, 读不到持久化数据就退回默认值
  it('站点数据被禁用时创建 store 不抛错', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })
    try {
      const pinia = createPinia()
      pinia.use(piniaPluginPersistedstate)
      // pinia 4 的插件在 install(app) 之前只是暂存, 不真正生效
      createApp({}).use(pinia)
      setActivePinia(pinia)

      expect(() => useUserStore()).not.toThrow()
      expect(useUserStore().loggedIn).toBe(false)
      expect(useUserStore().lastUsername).toBe('')
    }
    finally {
      if (original) {
        Object.defineProperty(window, 'localStorage', original)
      }
      else {
        delete window.localStorage
      }
    }
  })

  // 退出登录后, 之前发出的资料请求才回来: 不能把 userInfo 重新写回去
  it('退出后晚到的资料响应不会复活登录态', async () => {
    let resolve
    api.getUser.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    api.logout.mockResolvedValue({ code: 0 })
    const store = useUserStore()
    store.setLoggedIn()

    const pending = store.getUserInfo()
    await store.logout()
    resolve({
      code: 0,
      data: { id: 1, nickname: '旧账号', avatar: '', website: '', intro: '', email: '', article_like_set: [], comment_like_set: [] },
    })
    await pending

    expect(store.loggedIn).toBe(false)
    expect(store.userInfo.id).toBe('')
    expect(store.nickname).toBe('')
  })

  // 退出后立刻登录别的账号: 旧账号的晚到资料不能覆盖新账号
  it('换账号后旧账号的晚到资料不覆盖新账号', async () => {
    let resolveOld
    api.getUser.mockImplementationOnce(() => new Promise((r) => {
      resolveOld = r
    }))
    api.logout.mockResolvedValue({ code: 0 })
    const store = useUserStore()
    store.setLoggedIn()
    const oldRequest = store.getUserInfo()

    await store.logout()
    store.setLoggedIn()
    api.getUser.mockResolvedValueOnce({
      code: 0,
      data: { id: 2, nickname: '新账号', avatar: '', website: '', intro: '', email: '', article_like_set: [], comment_like_set: [] },
    })
    await store.getUserInfo()

    resolveOld({
      code: 0,
      data: { id: 1, nickname: '旧账号', avatar: '', website: '', intro: '', email: '', article_like_set: [], comment_like_set: [] },
    })
    await oldRequest

    expect(store.userInfo.id).toBe(2)
    expect(store.nickname).toBe('新账号')
  })
})
