import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useNotificationStore, useUserStore } from '@/store'
import NotificationPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getNotifications: vi.fn(),
    getUnreadNotificationCount: vi.fn().mockResolvedValue({ code: 0, data: 0 }),
    readNotifications: vi.fn().mockResolvedValue({ code: 0, data: 1 }),
    deleteNotifications: vi.fn().mockResolvedValue({ code: 0, data: 1 }),
  },
}))

const push = vi.fn()
const replace = vi.fn()
const routeState = vi.hoisted(() => ({ query: {} }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  // 模拟演示站的 hash + 子路径: 新标签打开的地址必须来自 resolve
  useRouter: () => ({ push, replace, resolve: to => ({ href: `/gin-vue-blog/#${to}` }) }),
}))

const items = [
  { id: 1, type: 1, is_read: false, from_nickname: '小明', content: '回复内容', article_id: 3, article_title: '某篇文章', created_at: '2026-09-05T00:00:00Z' },
  { id: 2, type: 2, is_read: true, from_nickname: '小红', content: '评论内容', article_id: 4, article_title: '另一篇', created_at: '2026-09-04T00:00:00Z' },
]

function mountPage() {
  return mount(NotificationPage, {
    global: {
      stubs: {
        BannerPage: { props: ['loading'], template: '<div :data-loading="String(loading)"><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  })
}

function login() {
  const userStore = useUserStore()
  userStore.userInfo = { ...userStore.userInfo, id: 1 }
  userStore.loggedIn = true
}

describe('站内通知页', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    push.mockReset()
    replace.mockReset()
    routeState.query = {}
    api.getNotifications.mockReset().mockResolvedValue({
      code: 0,
      data: { page_data: items.map(e => ({ ...e })), total: 2 },
    })
    api.readNotifications.mockReset().mockResolvedValue({ code: 0, data: 1 })
    // 上一条用例可能把删除换成一直 pending 的实现, 不还原会卡住后续删除
    api.deleteNotifications.mockReset().mockResolvedValue({ code: 0, data: 1 })
  })

  // 未登录不该发请求, 也不该显示空列表, 而是引导登录
  it('未登录时提示去登录, 不请求接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(api.getNotifications).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('登录后才能查看站内通知')
  })

  it('登录后拉取并渲染列表', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    expect(api.getNotifications).toHaveBeenCalledWith({ page_num: 1, page_size: 10 })
    expect(wrapper.text()).toContain('共 2 条通知')
    expect(wrapper.text()).toContain('小明')
    expect(wrapper.text()).toContain('回复了你')
    expect(wrapper.text()).toContain('评论了你的文章')
    expect(wrapper.text()).toContain('来自《某篇文章》')
  })

  // 一页跨好几天时按天分组, 扫一眼能分出今天和上周
  it('通知按天分组', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    expect(wrapper.vm.dayGroups.map(group => group.label)).toEqual(['2026-09-05', '2026-09-04'])
    expect(wrapper.text()).toContain('2026-09-05')
  })

  // 后端列表接口一直支持 is_read 过滤, 前台补上「全部 / 未读」切换
  // 类型筛选: 全部类型 / 回复我的 / 评论我的
  it('按类型筛选通知', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenCalled())

    const select = wrapper.find('#notify-kind')
    expect(select.findAll('option').map(o => o.text())).toEqual(['全部类型', '回复我的', '评论我的'])

    await select.setValue('reply')
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'reply',
    })))

    await select.setValue('')
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenLastCalledWith(expect.not.objectContaining({
      kind: 'reply',
    })))
  })

  it('可以切到只看未读, 再切回全部', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    await wrapper.findAll('button').find(b => b.text().startsWith('未读')).trigger('click')
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenLastCalledWith({ page_num: 1, page_size: 10, is_read: false }))

    await wrapper.findAll('button').find(b => b.text() === '全部').trigger('click')
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenLastCalledWith({ page_num: 1, page_size: 10 }))
  })

  // 筛选写进地址栏: 点进一条通知再后退, 还停在原来的筛选下
  it('筛选条件写进地址栏, 带筛选的地址按筛选加载', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    await wrapper.findAll('button').find(b => b.text().startsWith('未读')).trigger('click')
    expect(replace).toHaveBeenLastCalledWith({ query: expect.objectContaining({ unread: '1', page: undefined }) })

    // 从带筛选的地址进来 (后退 / 分享) 时, 首屏就按筛选请求
    api.getNotifications.mockClear()
    routeState.query = { unread: '1', kind: 'reply' }
    mountPage()
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenCalledWith(expect.objectContaining({
      is_read: false,
      kind: 'reply',
    })))
  })

  // 未读原来是「删除」旁边的小圆点, 看起来像删除按钮上的红点;
  // 现在改成卡片左侧的强调色竖条, 读屏标签也带「未读」
  it('未读通知有左侧竖条, 已读没有', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    const cards = wrapper.findAll('[data-unread]')
    expect(cards).toHaveLength(1)
    expect(cards[0].find('[class*="bg-accent"]').exists()).toBe(true)
    expect(cards[0].find('[role="button"]').attributes('aria-label')).toContain('未读')
    expect(wrapper.findAll('[role="button"]')[1].attributes('aria-label')).not.toContain('未读')
  })

  // 从通知点进文章再后退, 应该回到原来那一页, 而不是从头翻
  it('地址栏带 page 时直接请求那一页, 翻页写回地址', async () => {
    login()
    routeState.query = { page: '3' }
    api.getNotifications.mockResolvedValue({
      code: 0,
      data: { page_data: items.map(e => ({ ...e })), total: 25 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenCalledWith({ page_num: 3, page_size: 10 }))
    expect(wrapper.vm.current).toBe(3)

    wrapper.vm.current = 2
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenCalledWith({ page_num: 2, page_size: 10 }))
    expect(replace).toHaveBeenCalledWith({ query: { page: '2' } })
  })

  // 手动改地址或删掉通知后 ?page=9 会请求到空页, 看起来像「还没有通知」
  it('地址里的页码超过总页数时收回最后一页', async () => {
    login()
    routeState.query = { page: '9' }
    api.getNotifications.mockResolvedValue({
      code: 0,
      data: { page_data: items.map(e => ({ ...e })), total: 25 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.current).toBe(3))

    expect(replace).toHaveBeenCalledWith({ query: { page: '3' } })
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenCalledWith({ page_num: 3, page_size: 10 }))
  })

  // 一周内的通知显示相对时间, 更早的仍是日期
  it('最近的通知显示相对时间', async () => {
    login()
    api.getNotifications.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...items[0], created_at: new Date().toISOString() }], total: 1 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    expect(wrapper.text()).toContain('刚刚')
  })

  // 手机上日期原来会从中间的连字符断开, 变成「2024-01-」换行「05 18:00」
  it('通知时间不拆行', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    const date = wrapper.findAll('span').find(s => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s.attributes('title') || ''))
    expect(date.classes()).toContain('whitespace-nowrap')
  })

  // 导航不能等「标已读 + 重新取未读数」两次往返, 弱网下会像点不动
  it('点未读通知立即跳转, 标已读在后台完成', async () => {
    let resolveRead
    api.readNotifications.mockImplementationOnce(() => new Promise((r) => {
      resolveRead = r
    }))
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    await wrapper.vm.open(wrapper.vm.list[0])

    // 标记请求还没回来, 页面已经跳走
    expect(push).toHaveBeenCalledWith('/article/3')
    expect(wrapper.vm.list[0].is_read).toBe(false)

    resolveRead({ code: 0 })
    await vi.waitFor(() => expect(wrapper.vm.list[0].is_read).toBe(true))
    expect(api.readNotifications).toHaveBeenCalledWith([1])
  })

  // 整卡原来只有 @click, 键盘用户 Tab 不到; 现在要能聚焦并回车打开
  it('通知卡片可键盘聚焦并回车打开', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    const card = wrapper.findAll('[role="button"]').find(el => el.text().includes('小明'))
    expect(card.attributes('tabindex')).toBe('0')

    await card.trigger('keydown', { key: 'Enter' })
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/article/3'))
  })

  // 打开区域不是链接, Ctrl / Cmd+点击仍要按浏览器习惯新标签打开
  it('按 Ctrl+点击通知时在新标签打开, 当前页不跳转', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    const card = wrapper.findAll('[role="button"]').find(el => el.text().includes('小明'))
    await card.trigger('click', { ctrlKey: true })

    // window.open 必须同步发生在点击里, 否则等标记已读的请求回来会被弹窗拦截
    expect(openSpy).toHaveBeenCalledWith('/gin-vue-blog/#/article/3', '_blank', 'noopener,noreferrer')
    await vi.waitFor(() => expect(api.readNotifications).toHaveBeenCalledWith([1]))
    expect(push).not.toHaveBeenCalled()
    openSpy.mockRestore()
  })

  // 卡片里的「删除」是独立按钮, 在它上面回车不能顺带把通知打开
  it('在删除按钮上回车不会打开通知', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    const del = wrapper.findAll('button').find(b => b.text().includes('删除'))
    await del.trigger('keydown', { key: 'Enter' })
    expect(push).not.toHaveBeenCalled()
  })

  // 回归: role=button 里再包一个按钮, 读屏会念成「按钮 > 按钮」,
  // axe 报 nested-interactive; 删除按钮要放在可点区域外面
  it('打开通知的按钮里没有嵌套的按钮', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    expect(wrapper.findAll('[role="button"] button')).toHaveLength(0)
  })

  it('点已读通知不再重复请求标记', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    await wrapper.vm.open(wrapper.vm.list[1])

    expect(api.readNotifications).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/article/4')
  })

  it('全部已读把本页每条都置位', async () => {
    login()
    const notificationStore = useNotificationStore()
    notificationStore.unreadCount = 1
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    await wrapper.vm.readAll()

    expect(api.readNotifications).toHaveBeenCalledWith([])
    expect(wrapper.vm.list.every(e => e.is_read)).toBe(true)
  })

  // 头部下拉的「全部已读」只改 store 里那份名单: 这一页是独立列表,
  // 以前点完页面上还是一堆红点和可按的「全部标为已读」
  it('头部下拉点全部已读后, 本页条目也跟着置为已读', async () => {
    login()
    const notificationStore = useNotificationStore()
    notificationStore.unreadCount = 1
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    expect(wrapper.text()).toContain('全部标为已读')

    await notificationStore.read()

    await vi.waitFor(() => expect(wrapper.vm.list.every(e => e.is_read)).toBe(true))
    expect(wrapper.text()).not.toContain('全部标为已读')
  })

  // 标记接口失败时不要把条目说成已读; 跳转不受影响
  it('标记已读失败时保持未读并照常跳转', async () => {
    login()
    api.readNotifications.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    await wrapper.vm.open(wrapper.vm.list[0])

    expect(wrapper.vm.list[0].is_read).toBe(false)
    expect(push).toHaveBeenCalledWith('/article/3')
  })

  it('全部已读失败时本页条目保持未读', async () => {
    login()
    api.readNotifications.mockRejectedValue(new Error('boom'))
    const notificationStore = useNotificationStore()
    notificationStore.unreadCount = 1
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    await wrapper.vm.readAll()

    expect(wrapper.vm.list.every(e => e.is_read)).toBe(false)
  })

  // 翻页失败时不能停在上一页, 也不能留着旧的「共 N 条」和分页
  it('翻页失败时显示失败提示, 隐藏旧内容和计数', async () => {
    login()
    api.getNotifications.mockResolvedValue({
      code: 0,
      data: { page_data: items.map(e => ({ ...e })), total: 25 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageCount).toBe(3))
    expect(wrapper.text()).toContain('共 25 条通知')
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(true)

    api.getNotifications.mockRejectedValue(new Error('boom'))
    wrapper.vm.current = 2
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('共 25 条通知')
    expect(wrapper.text()).not.toContain('回复内容')
    expect(wrapper.find('nav[aria-label="分页"]').exists()).toBe(false)
  })

  // 重试时先清 loadError 会让上一页通知顶着新页码出现
  it('重试过程中保持失败提示, 不显示上一页通知', async () => {
    login()
    api.getNotifications.mockResolvedValue({
      code: 0,
      data: { page_data: items.map(e => ({ ...e })), total: 25 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageCount).toBe(3))

    api.getNotifications.mockRejectedValueOnce(new Error('boom'))
    wrapper.vm.current = 2
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getNotifications.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.get('[role="alert"] button').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('回复内容')

    resolveRetry({
      code: 0,
      data: { page_data: [{ ...items[0], id: 9, content: '第二页通知' }], total: 25 },
    })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).toContain('第二页通知')
    expect(wrapper.text()).not.toContain('回复内容')
  })

  // 首屏就失败、列表为空时, 重试不能因为 loading=true 被骨架屏整体盖掉
  it('首屏失败后重试保持失败提示, 不换成骨架屏', async () => {
    login()
    api.getNotifications.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getNotifications.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.get('[role="alert"] button').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.find('[data-loading]').attributes('data-loading')).toBe('false')

    resolveRetry({ code: 0, data: { page_data: [], total: 0 } })
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
  })

  it('翻页带上新页码重新请求', async () => {
    login()
    api.getNotifications.mockResolvedValue({
      code: 0,
      data: { page_data: items.map(e => ({ ...e })), total: 25 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(25))
    window.scrollTo = vi.fn()

    expect(wrapper.vm.pageCount).toBe(3)
    wrapper.vm.current = 2
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenCalledWith({ page_num: 2, page_size: 10 }))
    expect(window.scrollTo).toHaveBeenCalled()
  })

  it('没有通知时给出空状态', async () => {
    login()
    api.getNotifications.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    await wrapper.vm.$nextTick()

    const empty = wrapper.find('[data-empty="notifications"]')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain('还没有通知')
    expect(empty.text()).toContain('有人评论或回复你时')
    expect(empty.find('[class*="bell"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('共 0 条通知')
  })

  // 回归: 有通知但都被筛掉时, 空状态还写「还没有通知」, 看起来像消息丢了
  it('筛选后为空时说明原因, 并可以一键清除筛选', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    api.getNotifications.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    await wrapper.findAll('button').find(b => b.text().startsWith('未读')).trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    await wrapper.vm.$nextTick()

    const empty = wrapper.find('[data-empty="notifications"]')
    expect(empty.text()).toContain('没有未读通知')
    expect(empty.text()).not.toContain('还没有通知')

    await empty.find('button').trigger('click')
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenLastCalledWith({ page_num: 1, page_size: 10 }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-empty="notifications"]').text()).toContain('还没有通知')
  })

  it('接口失败时 loading 复位, 列表保持空数组', async () => {
    login()
    api.getNotifications.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.list).toEqual([])
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('还没有通知')
  })

  it('删除一条未读通知: 调接口、更新列表和未读数', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    api.getUnreadNotificationCount.mockClear()
    // 删除后会重新拉当前页: 后端返回剩下的条目
    api.getNotifications.mockResolvedValue({ code: 0, data: { page_data: [items[1]], total: 1 } })

    await wrapper.vm.remove(wrapper.vm.list[0])

    expect(api.deleteNotifications).toHaveBeenCalledWith([1])
    expect(wrapper.vm.list.map(e => e.id)).toEqual([2])
    expect(wrapper.vm.total).toBe(1)
    // 删的是未读, 铃铛上的数字要重新拉
    expect(api.getUnreadNotificationCount).toHaveBeenCalled()
  })

  // 回归: 连点「删除」以前会发两次请求, 第二次是 404
  it('删除请求在途时连点同一条只发一次', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    let resolve
    api.deleteNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const item = wrapper.vm.list[0]
    const first = wrapper.vm.remove(item)
    const second = wrapper.vm.remove(item)

    expect(api.deleteNotifications).toHaveBeenCalledTimes(1)
    await wrapper.vm.$nextTick()
    const button = wrapper.findAll('button').find(b => b.text().includes('删除中'))
    expect(button.attributes('disabled')).toBeDefined()

    // 删除成功后重新拉当前页返回剩下的条目
    api.getNotifications.mockResolvedValue({ code: 0, data: { page_data: [items[1]], total: 1 } })
    resolve({ code: 0, data: 1 })
    await Promise.all([first, second])
    expect(wrapper.vm.list.map(e => e.id)).toEqual([2])
  })

  // 删除一条后当前页会少一条, 下一页的第一条应该补上来; 页码保持不变
  it('删除后重新拉当前页, 页码不变', async () => {
    login()
    routeState.query = { page: '2' }
    api.getNotifications.mockResolvedValue({ code: 0, data: { page_data: items.map(e => ({ ...e })), total: 25 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    expect(api.getNotifications).toHaveBeenLastCalledWith({ page_num: 2, page_size: 10 })

    // 重新拉到的当前页由后端返回: 下一页的第一条补上来, 不是本地过滤后的旧列表
    api.getNotifications.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...items[0], id: 7, content: '补上来的那条' }], total: 24 },
    })
    const calls = api.getNotifications.mock.calls.length
    await wrapper.vm.remove(wrapper.vm.list[0])

    expect(wrapper.vm.current).toBe(2)
    expect(api.getNotifications).toHaveBeenCalledTimes(calls + 1)
    expect(api.getNotifications).toHaveBeenLastCalledWith({ page_num: 2, page_size: 10 })
    expect(wrapper.vm.list.map(e => e.id)).toEqual([7])
  })

  // 强刷时资料加载完成 (userId '' → 真实 id) 不是换账号: 不能清空列表、打回第 1 页
  it('资料加载完成时保留当前页, 不当作换账号', async () => {
    useUserStore().setLoggedIn()
    routeState.query = { page: '2' }
    api.getNotifications.mockResolvedValue({ code: 0, data: { page_data: [items[0]], total: 20 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    expect(api.getNotifications).toHaveBeenLastCalledWith({ page_num: 2, page_size: 10 })
    const calls = api.getNotifications.mock.calls.length

    useUserStore().userInfo = { ...useUserStore().userInfo, id: 1 }
    await new Promise(r => setTimeout(r, 0))

    expect(api.getNotifications).toHaveBeenCalledTimes(calls)
    expect(wrapper.vm.current).toBe(2)
  })

  // 旧 cookie 失效时首屏请求被 1201 拒绝, 拦截器清掉登录态: 用户重新登录后
  // 代际对不上, 必须补拉, 不能停在「加载失败」面板上
  it('首屏请求失败后重新登录会按当前页补拉', async () => {
    const userStore = useUserStore()
    userStore.setLoggedIn()
    api.getNotifications.mockRejectedValueOnce({ code: 1201, message: '请重新登录' })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    userStore.resetLoginState()
    userStore.setLoggedIn()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }

    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    expect(wrapper.vm.loadError).toBe(false)
  })

  // 换账号后不能沿用上一个账号的列表和页码: 新账号请求回来前也不能露出旧通知
  it('切换账号时清空旧数据并从第一页重新拉取', async () => {
    login()
    routeState.query = { page: '3' }
    let resolveB
    api.getNotifications
      .mockResolvedValueOnce({ code: 0, data: { page_data: items.map(e => ({ ...e })), total: 25 } })
      .mockImplementationOnce(() => new Promise((r) => {
        resolveB = r
      }))
    window.scrollTo = vi.fn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    expect(api.getNotifications).toHaveBeenCalledWith({ page_num: 3, page_size: 10 })

    const userStore = useUserStore()
    userStore.userInfo = { id: 2, nickname: 'B' }
    userStore.loggedIn = true
    await vi.waitFor(() => expect(wrapper.vm.list).toEqual([]))
    expect(wrapper.vm.total).toBe(0)
    expect(wrapper.vm.current).toBe(1)
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenLastCalledWith({ page_num: 1, page_size: 10 }))

    resolveB({ code: 0, data: { page_data: [{ ...items[0], id: 9, from_nickname: 'B 的通知' }], total: 1 } })
    await vi.waitFor(() => expect(wrapper.vm.list.map(e => e.id)).toEqual([9]))
  })

  // 退出后在同一页面重新登录: userId 从 '' 直接变成新 id, 不会走「换账号」分支。
  // 新账号的请求回来前, 旧账号的通知、摘要和总数都不能继续显示
  it('退出后重新登录不显示上一个账号的通知', async () => {
    login()
    let resolveB
    api.getNotifications
      .mockResolvedValueOnce({ code: 0, data: { page_data: items.map(e => ({ ...e })), total: 2 } })
      .mockImplementationOnce(() => new Promise((r) => {
        resolveB = r
      }))
    window.scrollTo = vi.fn()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    const userStore = useUserStore()
    userStore.resetLoginState()
    await vi.waitFor(() => expect(wrapper.vm.list).toEqual([]))
    expect(wrapper.vm.total).toBe(0)

    userStore.setLoggedIn()
    userStore.userInfo = { ...userStore.userInfo, id: 2 }
    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenCalledTimes(2))
    // B 的请求还没回来: 不能露出 A 的通知
    expect(wrapper.vm.list).toEqual([])
    expect(wrapper.vm.total).toBe(0)

    resolveB({ code: 0, data: { page_data: [{ ...items[0], id: 9, from_nickname: 'B 的通知' }], total: 1 } })
    await vi.waitFor(() => expect(wrapper.vm.list.map(e => e.id)).toEqual([9]))
  })

  // 删除请求在途时换了账号: 旧账号的删除响应不能减新账号的总数、过滤新账号的列表
  it('换账号后旧账号的删除响应不改新账号的列表和总数', async () => {
    login()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    let resolveDel
    api.deleteNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolveDel = r
    }))
    const pending = wrapper.vm.remove(wrapper.vm.list[0])

    api.getNotifications.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...items[0], id: 9, from_nickname: 'B 的通知' }], total: 5 },
    })
    const userStore = useUserStore()
    userStore.resetLoginState()
    userStore.userInfo = { ...userStore.userInfo, id: 2, nickname: 'B' }
    userStore.setLoggedIn()
    await vi.waitFor(() => expect(wrapper.vm.total).toBe(5))

    resolveDel({ code: 0, data: 1 })
    await pending

    expect(wrapper.vm.total).toBe(5)
    expect(wrapper.vm.list.map(e => e.id)).toEqual([9])
  })

  // 退出登录时在途的请求晚回来, 也不能把上一个账号的通知填回列表
  it('退出登录时旧请求的结果不会填回列表', async () => {
    login()
    let resolveA
    api.getNotifications.mockImplementationOnce(() => new Promise((r) => {
      resolveA = r
    }))

    const wrapper = mountPage()
    const userStore = useUserStore()
    userStore.resetLoginState()
    await vi.waitFor(() => expect(wrapper.text()).toContain('登录后才能查看站内通知'))
    expect(api.getNotifications).toHaveBeenCalledTimes(1)

    resolveA({ code: 0, data: { page_data: items.map(e => ({ ...e })), total: 2 } })
    await new Promise(r => setTimeout(r, 0))

    expect(wrapper.vm.list).toEqual([])
    expect(wrapper.vm.total).toBe(0)
  })

  // 刷新后已登录、资料未返回: 通知接口只认 cookie, 应该照常加载
  it('已登录但资料未返回时照常加载通知', async () => {
    useUserStore().setLoggedIn()
    const wrapper = mountPage()

    await vi.waitFor(() => expect(api.getNotifications).toHaveBeenCalled())
    expect(wrapper.text()).not.toContain('登录后才能查看站内通知')
  })
})
