import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { useAppStore, useUserStore } from '@/store'
import UserPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getUser: vi.fn(),
    updateUser: vi.fn().mockResolvedValue({ code: 0 }),
    changePassword: vi.fn().mockResolvedValue({ code: 0 }),
    getFavorites: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [] } }),
    removeFavorite: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

const push = vi.fn()
const routeLeave = vi.hoisted(() => ({ fn: null }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push }),
  onBeforeRouteLeave: (fn) => {
    routeLeave.fn = fn
  },
}))

const userData = {
  id: 7,
  nickname: '阵雨',
  avatar: 'public/uploaded/a.jpg',
  website: 'https://a.com',
  intro: '我的简介',
  email: 'a@b.com',
  article_like_set: [],
  comment_like_set: [],
}

function mountPage() {
  return mount(UserPage, {
    global: {
      stubs: {
        BannerPage: { template: '<div><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  })
}

describe('个人中心', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    clearReadHistory()
    push.mockClear()
    api.updateUser.mockReset().mockResolvedValue({ code: 0 })
    api.changePassword.mockReset().mockResolvedValue({ code: 0 })
    // 有的用例会 mockReset 收藏接口来模拟慢响应, 每个用例都恢复默认
    api.getFavorites.mockReset().mockResolvedValue({ code: 0, data: { page_data: [] } })
    api.removeFavorite.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
    window.$notify = { success: vi.fn() }
    routeLeave.fn = null
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('getUserInfo 返回后表单会同步真实资料', async () => {
    // 回归 FE1: form 是 setup 阶段拷的快照, getUserInfo 是 onMounted 里异步取的,
    // 不重新同步的话页面显示默认头像和空表单
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    expect(wrapper.vm.form.avatar).toBe('public/uploaded/a.jpg')
    expect(wrapper.vm.form.intro).toBe('我的简介')
    expect(wrapper.vm.form.website).toBe('https://a.com')
    expect(wrapper.vm.form.email).toBe('a@b.com')
    expect(push).not.toHaveBeenCalled()
  })

  // 会话失效后重新登录不会重新挂载这个页面: 不监听账号变化的话,
  // 表单和收藏还是上一个账号的, 直接点「修改」会写进新账号
  it('账号变化时清掉旧资料并重新拉取', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.profileReady).toBe(true))
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenCalled())
    const favCalls = api.getFavorites.mock.calls.length

    const other = { ...userData, id: 8, nickname: '另一个账号', intro: 'B 的简介' }
    api.getUser.mockResolvedValue({ code: 0, data: other })
    store.userInfo = other

    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('另一个账号'))
    expect(wrapper.vm.form.intro).toBe('B 的简介')
    expect(api.getFavorites.mock.calls.length).toBeGreaterThan(favCalls)
  })

  // 换账号时 A 的收藏请求还没回来: 旧响应不能写进 B 的列表,
  // 也不能因为 favLoading 还占着就把 B 的首次加载吞掉
  it('换账号时上个账号在途的收藏不会写进新账号', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()

    // 第一次收藏请求挂起, 模拟慢响应
    let resolveOld
    api.getFavorites.mockReset()
    api.getFavorites.mockImplementationOnce(() => new Promise((resolve) => {
      resolveOld = resolve
    })).mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 1, title: 'B 的收藏', created_at: '2026-01-01T00:00:00Z' }], total: 1 },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.profileReady).toBe(true))
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenCalledTimes(1))

    const other = { ...userData, id: 8, nickname: '另一个账号' }
    api.getUser.mockResolvedValue({ code: 0, data: other })
    store.userInfo = other
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenCalledTimes(2))

    // A 的请求现在才回来
    resolveOld({ code: 0, data: { page_data: [{ id: 99, title: 'A 的收藏', created_at: '2026-01-01T00:00:00Z' }], total: 1 } })
    await flushPromises()

    expect(wrapper.vm.favorites.map(item => item.id)).toEqual([1])
    expect(wrapper.vm.favLoading).toBe(false)
  })

  // 退出 / 会话失效后留在个人中心只能看到一份不能提交的旧表单, 回首页
  it('退出登录后回到首页, 表单不再可提交', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.profileReady).toBe(true))

    store.resetLoginState()
    await flushPromises()

    expect(push).toHaveBeenCalledWith('/')
    expect(wrapper.vm.profileReady).toBe(false)
  })

  // 资料请求在离开页面后才回来: 不能因为「没有 userId」把用户再 push 一次首页,
  // 抢掉他这时的导航
  it('离开页面后晚到的资料响应不再跳转首页', async () => {
    let resolveGet
    api.getUser.mockImplementationOnce(() => new Promise((resolve) => {
      resolveGet = resolve
    }))
    const store = useUserStore()
    store.setLoggedIn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getUser).toHaveBeenCalled())
    wrapper.unmount()
    // 离开后会话失效: getUserInfo 会丢弃这份响应, userId 变空
    store.resetLoginState()

    resolveGet({ code: 0, data: userData })
    await flushPromises()

    expect(push).not.toHaveBeenCalled()
  })

  // 会话失效 / 被踢下线时登录态已经清掉, 不能再让「未保存的修改」拦住离开:
  // 取消的话会停在已登出但表单还在、保存必然 401 的半截状态
  it('会话失效时不再拦截未保存确认', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.profileReady).toBe(true))

    wrapper.vm.form.nickname = '改到一半'
    window.confirm.mockReturnValue(false) // 只要弹出确认就当作被拦住

    let leftWithoutPrompt = false
    push.mockImplementationOnce(() => {
      // 模拟真实路由在 push 期间同步调用离开守卫
      leftWithoutPrompt = routeLeave.fn()
      return Promise.resolve()
    })

    store.resetLoginState()
    await flushPromises()

    expect(push).toHaveBeenCalledWith('/')
    expect(leftWithoutPrompt).toBe(true)
    expect(window.confirm).not.toHaveBeenCalled()
  })

  // 后端按列宽拒绝超长值, 输入框上先拦住, 不用等保存后才看到「太长了」
  it('资料字段的输入长度和后端列宽一致', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    const maxlength = label => wrapper.find(`input[placeholder="请输入${label}"]`).attributes('maxlength')
    expect(maxlength('昵称')).toBe('30')
    expect(maxlength('个人网站')).toBe('255')
    expect(maxlength('简介')).toBe('255')
    expect(maxlength('邮箱')).toBe('50')
    expect(wrapper.find('input[placeholder="请输入旧密码"]').attributes('maxlength')).toBe('20')
    expect(wrapper.find('input[placeholder="请输入新密码"]').attributes('maxlength')).toBe('20')
  })

  it('提交时发送的是原始相对路径, 不是展示地址', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))
    await wrapper.vm.updateUserInfo()

    // FE2: 存进库的必须是 public/uploaded/a.jpg, 不能是带域名或带前导 / 的展示地址
    expect(api.updateUser).toHaveBeenCalledWith(
      expect.objectContaining({ avatar: 'public/uploaded/a.jpg' }),
    )
    // 保存已经成功, 之后的资料刷新失败不该再弹一条错误
    expect(api.getUser).toHaveBeenLastCalledWith({ silent: true })
  })

  // 邮箱是登录账号, 后端不支持修改: 输入框只读, 提交时也不带它
  it('邮箱只读, 保存资料时不提交邮箱', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))
    await wrapper.vm.updateUserInfo()

    const emailInput = wrapper.findAll('input').find(i => i.element.value === 'a@b.com')
    expect(emailInput).toBeTruthy()
    expect(emailInput.attributes('readonly')).toBeDefined()
    expect(api.updateUser.mock.calls[0][0]).not.toHaveProperty('email')
  })

  it('资料 / 密码输入框都有 label, 邮箱的说明也关联到输入框', async () => {
    // 回归: 字段名原来是 input 的兄弟节点, 读屏只能靠 placeholder 猜
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    for (const text of ['昵称', '个人网站', '简介', '邮箱', '旧密码', '新密码', '确认新密码']) {
      const label = wrapper.findAll('label').find(l => l.text().startsWith(text))
      expect(label, text).toBeTruthy()
      expect(label.find('input').exists(), text).toBe(true)
    }

    const emailInput = wrapper.findAll('label input').find(i => i.attributes('aria-describedby') === 'user-email-hint')
    expect(emailInput).toBeTruthy()
    expect(wrapper.find('#user-email-hint').text()).toContain('暂不支持修改')

    // 浏览器的密码管理器按 autocomplete 区分「当前密码 / 新密码」
    expect(wrapper.find('input[autocomplete="nickname"]').exists()).toBe(true)
    expect(wrapper.find('input[autocomplete="email"]').exists()).toBe(true)
    expect(wrapper.find('input[autocomplete="current-password"]').exists()).toBe(true)
    expect(wrapper.findAll('input[autocomplete="new-password"]')).toHaveLength(2)
  })

  // 手机上头像和表单并排会把输入框挤到 217px 宽, 网址写长一点就看不全
  it('窄屏下头像单独占一行, 表单占满整行', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    const [avatarCol, fieldsCol] = wrapper.findAll('.grid.grid-cols-12 > div')
    expect(avatarCol.classes()).toEqual(expect.arrayContaining(['col-span-12', 'sm:col-span-4']))
    expect(fieldsCol.classes()).toEqual(expect.arrayContaining(['col-span-12', 'min-w-0', 'sm:col-span-8']))
  })

  it('未登录时跳回首页', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: { ...userData, id: '' } })
    useUserStore().setLoggedIn()
    mountPage()
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/'))
  })

  // 网络错误不能被当成「没登录」直接踢回首页, 也不该渲染一份空表单
  it('资料拉取失败时留在本页给重试入口', async () => {
    api.getUser.mockRejectedValue(new Error('network'))
    useUserStore().setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.profileError).toBe(true))

    expect(push).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('个人信息没加载出来')
  })

  // 已登录时资料接口失败同样不能显示空表单, 否则一点保存就把资料清空
  it('已登录时资料拉取失败也不渲染空表单', async () => {
    api.getUser.mockRejectedValue(new Error('network'))
    const store = useUserStore()
    store.setLoggedIn()
    store.userInfo = { ...store.userInfo, id: 7 }
    store.loggedIn = true
    const wrapper = mountPage()

    await vi.waitFor(() => expect(wrapper.vm.profileError).toBe(true))
    expect(wrapper.text()).toContain('个人信息没加载出来')
    expect(wrapper.find('input[placeholder="请输入昵称"]').exists()).toBe(false)
    expect(push).not.toHaveBeenCalled()
  })

  // 资料没回来前表单是空壳: 不能渲染, 也不能提交
  it('资料没加载出来前不渲染空表单, 保存按钮不可用', async () => {
    let resolve
    api.getUser.mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    useUserStore().setLoggedIn()
    const wrapper = mountPage()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('加载中…')
    expect(wrapper.find('button[type="submit"]').exists()).toBe(false)
    await wrapper.vm.updateUserInfo()
    expect(api.updateUser).not.toHaveBeenCalled()

    resolve({ code: 0, data: userData })
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))
    const save = wrapper.findAll('button[type="submit"]').find(b => b.text() === '修改')
    expect(save.attributes('disabled')).toBeUndefined()
  })

  // 重试资料时先清 profileError 会先闪回空表单
  it('重试资料时保持失败提示和加载态', async () => {
    api.getUser.mockRejectedValueOnce(new Error('network'))
    const store = useUserStore()
    store.setLoggedIn()
    store.userInfo = { ...store.userInfo, id: 7 }
    store.loggedIn = true
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.profileError).toBe(true))

    let resolveRetry
    api.getUser.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.profileLoading).toBe(true)
    expect(wrapper.vm.profileError).toBe(true)
    expect(wrapper.text()).toContain('个人信息没加载出来')
    expect(wrapper.text()).not.toContain('重新加载')

    resolveRetry({ code: 0, data: userData })
    await vi.waitFor(() => expect(wrapper.vm.profileReady).toBe(true))
    expect(wrapper.vm.profileError).toBe(false)
  })

  it('修改密码成功后退出登录并打开登录框', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    Object.assign(wrapper.vm.pwd, {
      old_password: '123456',
      new_password: '654321',
      confirm: '654321',
    })
    await wrapper.vm.updatePassword()

    expect(api.changePassword).toHaveBeenCalledWith({
      old_password: '123456',
      new_password: '654321',
    })
    // 后端已经撤销 token, 本地也要退出
    expect(store.loggedIn).toBe(false)
    expect(useAppStore().loginFlag).toBe(true)
    expect(push).toHaveBeenCalledWith('/')
    expect(window.$notify.success).toHaveBeenCalled()
  })

  it('两次新密码不一致时不调接口', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    Object.assign(wrapper.vm.pwd, {
      old_password: '123456',
      new_password: '654321',
      confirm: '654',
    })
    await wrapper.vm.updatePassword()

    expect(window.$message.warning).toHaveBeenCalled()
    expect(api.changePassword).not.toHaveBeenCalled()
  })

  it('列出我收藏的文章, 点标题进详情', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    api.getFavorites.mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 3, title: '收藏的文章', created_at: '2024-01-01T00:00:00Z', favorited_at: '2026-02-01T00:00:00Z' }] },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenCalled())

    expect(wrapper.text()).toContain('我的收藏')
    // 收藏区有「我的评论」入口
    expect(wrapper.findAll('a').some(a => a.text().includes('我的评论'))).toBe(true)
    // 本地稍后读也在这里给入口, 不用去页脚找
    expect(wrapper.findAll('a').some(a => a.text().trim() === '稍后读' && a.attributes('href') === '/later')).toBe(true)
    expect(wrapper.text()).toContain('收藏的文章')
  })

  // 不想再收藏了, 直接在列表里移出, 不用点进文章
  it('可以在列表里移出收藏', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    api.getFavorites.mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 3, title: '收藏的文章', created_at: '2024-01-01T00:00:00Z', favorited_at: '2026-02-01T00:00:00Z' }] },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.find('button[aria-label="移出收藏：收藏的文章"]').exists()).toBe(true))
    await flushPromises()
    await wrapper.find('button[aria-label="移出收藏：收藏的文章"]').trigger('click')

    await vi.waitFor(() => expect(wrapper.find('a[href="/article/3"]').exists()).toBe(false))
    expect(wrapper.text()).toContain('还没有收藏的文章')
    expect(api.removeFavorite).toHaveBeenCalledWith(3)
    expect(window.$message.success).toHaveBeenCalledWith('已移出收藏')
  })

  // 收藏里也标出读过的, 找回来重读时不用一篇篇点
  it('收藏列表标出读过的文章', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    api.getFavorites.mockResolvedValue({
      code: 0,
      data: {
        page_data: [
          { id: 3, title: '读过的收藏', created_at: '2024-01-01T00:00:00Z', favorited_at: '2026-02-01T00:00:00Z' },
          { id: 4, title: '没读的收藏', created_at: '2024-01-02T00:00:00Z', favorited_at: '2026-02-02T00:00:00Z' },
        ],
      },
    })
    recordReadHistory({ id: 3, title: '读过的收藏' })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.findAll('li').length).toBeGreaterThanOrEqual(2))

    const items = wrapper.findAll('li')
    const readItem = items.find(li => li.text().includes('读过的收藏'))
    const unreadItem = items.find(li => li.text().includes('没读的收藏'))
    expect(readItem.text()).toContain('已读')
    expect(unreadItem.text()).not.toContain('已读')
    // 显示的是收藏时间, 不是文章发布时间
    expect(wrapper.text()).toContain('2026-02-01')
    expect(wrapper.text()).not.toContain('2024-01-01')
  })

  // 收藏多了以后按标题 / 摘要找自己收藏的文章
  it('按关键字搜索收藏', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenCalled())

    wrapper.vm.favInput = ' 缓存 '
    wrapper.vm.handleFavSearch()
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenLastCalledWith({
      page_num: 1,
      page_size: 20,
      keyword: '缓存',
    }))

    api.getFavorites.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    wrapper.vm.handleFavSearch()
    await vi.waitFor(() => expect(wrapper.text()).toContain('没有找到匹配的收藏'))

    await wrapper.findAll('button').find(b => b.text() === '清除').trigger('click')
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenLastCalledWith({
      page_num: 1,
      page_size: 20,
    }))
  })

  // 回归: 首次收藏还在路上时搜索, 曾被 favLoading 直接挡掉,
  // 用户敲了关键字却一直显示旧列表
  it('收藏加载中搜索也能生效, 旧响应不会覆盖结果', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()

    let resolveOld
    api.getFavorites.mockReset()
    api.getFavorites.mockImplementationOnce(() => new Promise((resolve) => {
      resolveOld = resolve
    })).mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 3, title: '缓存的文章', favorited_at: '2026-02-01T00:00:00Z' }], total: 1 },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.profileReady).toBe(true))
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenCalledTimes(1))

    wrapper.vm.favInput = ' 缓存 '
    wrapper.vm.handleFavSearch()
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenLastCalledWith({
      page_num: 1,
      page_size: 20,
      keyword: '缓存',
    }))
    await vi.waitFor(() => expect(wrapper.text()).toContain('缓存的文章'))

    // 慢请求晚回来也不能把搜索结果换回全部收藏
    resolveOld({ code: 0, data: { page_data: [{ id: 1, title: '全部收藏', favorited_at: '2026-01-01T00:00:00Z' }], total: 1 } })
    await flushPromises()

    expect(wrapper.vm.favorites.map(item => item.id)).toEqual([3])
    expect(wrapper.vm.favLoading).toBe(false)
  })

  // 收藏多了以后只靠每行日期很难扫, 按月份分段, 但列表本身仍保持收藏时间倒序
  it('收藏按月份分组, 同月只出现一次标题', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    api.getFavorites.mockResolvedValue({
      code: 0,
      data: {
        page_data: [
          { id: 1, title: '二月甲', favorited_at: '2026-02-10T00:00:00Z' },
          { id: 2, title: '二月乙', favorited_at: '2026-02-01T00:00:00Z' },
          { id: 3, title: '一月', favorited_at: '2026-01-05T00:00:00Z' },
        ],
        total: 3,
      },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenCalled())

    const headings = wrapper.findAll('h3').map(h => h.text())
    expect(headings).toEqual(['2026 年 2 月', '2026 年 1 月'])
    // 分组只是插入标题, 不打乱原来的收藏时间顺序
    expect(wrapper.vm.favoriteGroups.flatMap(g => g.items.map(item => item.id))).toEqual([1, 2, 3])
  })

  it('没有收藏时给出提示, 不是一片空白', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    api.getFavorites.mockResolvedValue({ code: 0, data: { page_data: [] } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getFavorites).toHaveBeenCalled())
    expect(wrapper.text()).toContain('还没有收藏的文章')
  })

  // 回归: 收藏接口失败原来也显示「还没有收藏的文章」
  it('收藏加载失败时给出重试入口, 不假装没有收藏', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    api.getFavorites.mockReset().mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.favError).toBe(true))

    expect(wrapper.text()).toContain('收藏没加载出来')
    expect(wrapper.text()).not.toContain('还没有收藏的文章')
  })

  it('收藏超过一页时可以加载更多', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    api.getFavorites.mockReset()
    api.getFavorites
      .mockResolvedValueOnce({ code: 0, data: { total: 3, page_data: [
        { id: 1, title: '第一篇收藏', favorited_at: '2026-03-01T00:00:00Z' },
        { id: 2, title: '第二篇收藏', favorited_at: '2026-02-01T00:00:00Z' },
      ] } })
      .mockResolvedValueOnce({ code: 0, data: { total: 3, page_data: [
        { id: 3, title: '第三篇收藏', favorited_at: '2026-01-01T00:00:00Z' },
      ] } })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.text()).toContain('第一篇收藏'))
    expect(wrapper.text()).toContain('还有 1 篇')

    await wrapper.findAll('button').find(b => b.text().includes('加载更多')).trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('第三篇收藏'))
    expect(api.getFavorites).toHaveBeenLastCalledWith({ page_num: 2, page_size: 20 })
    expect(wrapper.text()).not.toContain('加载更多')
  })

  // 加载更多失败以前只是静默恢复成原按钮: 用户看不出失败, 也没有重试语义
  it('加载更多失败时在原按钮位置给出重试, 已加载的收藏保留', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    api.getFavorites.mockReset()
    api.getFavorites
      .mockResolvedValueOnce({ code: 0, data: { total: 3, page_data: [
        { id: 1, title: '第一篇收藏', favorited_at: '2026-03-01T00:00:00Z' },
        { id: 2, title: '第二篇收藏', favorited_at: '2026-02-01T00:00:00Z' },
      ] } })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ code: 0, data: { total: 3, page_data: [
        { id: 3, title: '第三篇收藏', favorited_at: '2026-01-01T00:00:00Z' },
      ] } })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.text()).toContain('第一篇收藏'))

    await wrapper.findAll('button').find(b => b.text().includes('加载更多')).trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('还有 1 篇没加载出来'))
    expect(wrapper.text()).toContain('第一篇收藏')
    expect(wrapper.text()).toContain('点击重试')

    await wrapper.findAll('button').find(b => b.text() === '点击重试').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('第三篇收藏'))
    expect(api.getFavorites).toHaveBeenLastCalledWith({ page_num: 2, page_size: 20 })
    expect(wrapper.text()).not.toContain('点击重试')
  })

  // 回归: 连点「修改」以前会重复提交资料
  it('资料保存请求在途时连点只提交一次', async () => {
    let resolve
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    api.updateUser.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    useUserStore().setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    const first = wrapper.vm.updateUserInfo()
    const second = wrapper.vm.updateUserInfo()
    expect(api.updateUser).toHaveBeenCalledTimes(1)
    await wrapper.vm.$nextTick()

    const button = wrapper.findAll('button').find(b => b.text().includes('保存中'))
    expect(button.attributes('disabled')).toBeDefined()

    resolve({ code: 0 })
    await Promise.all([first, second])
    expect(wrapper.findAll('button').find(b => b.text() === '修改').attributes('disabled')).toBeUndefined()
  })

  // 回归: 连点「修改密码」第二次会拿着已经失效的旧密码再提交, 报错像是改密码失败
  it('改密码请求在途时连点只提交一次', async () => {
    let resolve
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    api.changePassword.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const store = useUserStore()
    store.setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    Object.assign(wrapper.vm.pwd, {
      old_password: '123456',
      new_password: '654321',
      confirm: '654321',
    })
    const first = wrapper.vm.updatePassword()
    const second = wrapper.vm.updatePassword()
    expect(api.changePassword).toHaveBeenCalledTimes(1)
    await wrapper.vm.$nextTick()

    const button = wrapper.findAll('button').find(b => b.text().includes('修改中'))
    expect(button.attributes('disabled')).toBeDefined()

    resolve({ code: 0 })
    await Promise.all([first, second])
    expect(store.loggedIn).toBe(false)
  })

  // 回车提交走的是 form 的原生 submit, 资料和改密各是一个 form
  it('资料 / 改密都是 form, 提交事件分别走保存', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    useUserStore().setLoggedIn()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    const forms = wrapper.findAll('form')
    // 资料、改密, 加上收藏区的搜索框
    expect(forms).toHaveLength(3)

    await forms[0].trigger('submit')
    await vi.waitFor(() => expect(api.updateUser).toHaveBeenCalledTimes(1))

    Object.assign(wrapper.vm.pwd, {
      old_password: '123456',
      new_password: '654321',
      confirm: '654321',
    })
    await forms[1].trigger('submit')
    await vi.waitFor(() => expect(api.changePassword).toHaveBeenCalledWith({
      old_password: '123456',
      new_password: '654321',
    }))
  })

  // 资料 / 改密填过内容后离开要提醒; 保存资料成功后不再拦
  it('资料有未保存修改时离开会询问, 保存后不再提示', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))
    expect(typeof routeLeave.fn).toBe('function')
    expect(wrapper.vm.confirmLeave()).toBe(true)
    expect(window.confirm).not.toHaveBeenCalled()

    wrapper.vm.form.nickname = '新昵称'
    window.confirm.mockReturnValue(false)
    expect(wrapper.vm.confirmLeave()).toBe(false)
    expect(routeLeave.fn()).toBe(false)

    await wrapper.vm.updateUserInfo()
    await vi.waitFor(() => expect(api.updateUser).toHaveBeenCalled())
    expect(wrapper.vm.confirmLeave()).toBe(true)
  })

  it('改密表单填过内容也算未保存', async () => {
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    const store = useUserStore()
    store.setLoggedIn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.nickname).toBe('阵雨'))

    wrapper.vm.pwd.new_password = 'abcdef'
    window.confirm.mockReturnValue(false)
    expect(wrapper.vm.confirmLeave()).toBe(false)
    expect(window.confirm).toHaveBeenCalledTimes(1)
  })
})

// 手机上改密码输错看不见, 三格共用一个「显示 / 隐藏」
describe('个人中心的密码可见切换', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    api.getFavorites.mockResolvedValue({ code: 0, data: { page_data: [] } })
    window.$message = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
  })

  it('点显示密码后三格都变成明文, 再点回到密文', async () => {
    const wrapper = mountPage()
    await flushPromises()

    const oldPwd = () => wrapper.find('input[autocomplete="current-password"]')
    const newPwd = () => wrapper.find('input[autocomplete="new-password"]')
    expect(oldPwd().attributes('type')).toBe('password')
    expect(newPwd().attributes('type')).toBe('password')

    await wrapper.findAll('button').find(b => b.text() === '显示密码').trigger('click')
    expect(oldPwd().attributes('type')).toBe('text')
    expect(newPwd().attributes('type')).toBe('text')

    await wrapper.findAll('button').find(b => b.text() === '隐藏密码').trigger('click')
    expect(oldPwd().attributes('type')).toBe('password')
  })
})

// 改密码时开着大写锁定: 用户看不到输入内容, 只会看到「密码错误」
describe('个人中心的大写锁定提示', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getUser.mockResolvedValue({ code: 0, data: userData })
    api.getFavorites.mockResolvedValue({ code: 0, data: { page_data: [] } })
    window.$message = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
  })

  it('检测到大写锁定显示提示', async () => {
    const wrapper = mountPage()
    await flushPromises()

    const input = wrapper.find('input[autocomplete="current-password"]')
    const event = new KeyboardEvent('keydown', { key: 'A' })
    event.getModifierState = () => true
    input.element.dispatchEvent(event)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('大写锁定已开启')
  })
})
