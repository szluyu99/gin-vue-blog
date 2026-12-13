import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import api from '@/api'
import { useUnsavedGuard } from '@/composables/useUnsavedGuard'
import { useAppStore, useNotificationStore, useUserStore } from '@/store'
import AppHeader from './AppHeader.vue'

// 能力开关: 默认是有后端的动态站, 单条用例切成静态站
const caps = vi.hoisted(() => ({ auth: true, comment: true, reaction: true }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))
function asStatic(fn) {
  Object.assign(caps, { auth: false, comment: false, reaction: false })
  return Promise.resolve().then(fn).finally(() => Object.assign(caps, { auth: true, comment: true, reaction: true }))
}

vi.mock('@/api', () => ({
  default: {
    getUnreadNotificationCount: vi.fn().mockResolvedValue({ code: 0, data: 0 }),
    getNotifications: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    readNotifications: vi.fn().mockResolvedValue({ code: 0 }),
    logout: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

// 个人中心带「有未保存的修改」确认, 用来验证退出登录时不会被它拦住
const DirtyProfile = defineComponent({
  name: 'DirtyProfile',
  setup() {
    useUnsavedGuard(ref(true))
    return () => h('div')
  },
})

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', name: 'Home', component: { template: '<div />' } },
    { path: '/user', name: 'User', component: DirtyProfile },
    { path: '/search', name: 'Search', component: { template: '<div />' }, meta: { plainNav: true } },
    { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
  ],
})

function mountHeader() {
  // 带上 RouterView: 退出登录的「未保存」确认挂在路由组件上,
  // 只挂 AppHeader 的话守卫根本不会注册
  return mount({
    components: { AppHeader },
    template: '<div><AppHeader /><RouterView /></div>',
  }, {
    global: { plugins: [router], stubs: { MobileSideBar: true } },
  })
}

describe('顶部导航', () => {
  // 静态站没有账号体系, 顶栏不给登录入口
  it('没有账号能力时不显示登录', () => asStatic(async () => {
    const wrapper = mountHeader()
    await router.isReady()
    expect(wrapper.text()).not.toContain('登录')
  }))

  beforeEach(() => {
    setActivePinia(createPinia())
    api.getUnreadNotificationCount.mockClear()
    // 上一条用例可能把 logout 换成未完成的 Promise, 不还原会卡住后续退出
    api.logout.mockReset().mockResolvedValue({ code: 0 })
  })

  // 在子页面里时父菜单也要高亮, 不然看不出自己在「发现」还是「娱乐」下面
  it('浏览子菜单页面时父菜单高亮', async () => {
    const wrapper = mountHeader()
    await router.push('/archives')
    await flushPromises()

    const discover = wrapper.findAll('button').find(b => b.text().includes('发现'))
    expect(discover.classes()).toContain('text-primary')
  })

  // 专栏列表以前只能从文章的专栏名点进去, 发现菜单里补一个入口
  it('发现菜单可以进入专栏列表', () => {
    const wrapper = mountHeader()
    const link = wrapper.findAll('a').find(a => a.attributes('href') === '/series')

    expect(link).toBeTruthy()
    expect(link.text()).toContain('专栏')
  })

  // Ctrl / Cmd + K 直接开搜索, 不用先找搜索图标
  it('搜索快捷键 Ctrl / Cmd + K 打开搜索, 不按修饰键不响应', async () => {
    const appStore = useAppStore()
    mountHeader()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
    expect(appStore.searchFlag).toBe(true)

    appStore.setSearchFlag(false)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'K', metaKey: true, bubbles: true }))
    expect(appStore.searchFlag).toBe(true)

    appStore.setSearchFlag(false)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }))
    expect(appStore.searchFlag).toBe(false)
  })

  // 强刷时资料加载完成 (userId '' → 真实 id) 不是换账号, 首屏已经拉过未读数
  it('资料加载完成时不重复拉取未读数', async () => {
    const userStore = useUserStore()
    userStore.setLoggedIn()
    mountHeader()
    await vi.waitFor(() => expect(api.getUnreadNotificationCount).toHaveBeenCalledTimes(1))

    userStore.userInfo = { ...userStore.userInfo, id: 7 }
    await flushPromises()

    expect(api.getUnreadNotificationCount).toHaveBeenCalledTimes(1)
  })

  // 首屏未读数请求失败时不能把「拉过」记成成功: 资料加载完成后要补拉一次,
  // 否则铃铛红点会一直是 0
  it('首屏未读数请求失败后资料加载完成会补拉', async () => {
    const userStore = useUserStore()
    userStore.setLoggedIn()
    api.getUnreadNotificationCount.mockRejectedValueOnce(new Error('boom'))
    mountHeader()
    await vi.waitFor(() => expect(api.getUnreadNotificationCount).toHaveBeenCalledTimes(1))
    await flushPromises()

    userStore.userInfo = { ...userStore.userInfo, id: 7 }
    await vi.waitFor(() => expect(api.getUnreadNotificationCount).toHaveBeenCalledTimes(2))
  })

  // 头像原来是一张 img, 下拉菜单靠 :focus-within 展开, 它自己却不可聚焦:
  // 键盘用户打不开「个人中心 / 退出登录」
  it('登录后的头像是一个可聚焦的菜单按钮', () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1, avatar: '', nickname: '博主' }
    userStore.loggedIn = true
    const wrapper = mountHeader()

    const btn = wrapper.find('button[aria-label="用户菜单"]')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('aria-haspopup')).toBe('true')
    // 按钮已经有名称, 里面的头像图不再重复念一遍
    expect(btn.find('img').attributes('alt')).toBe('')
    expect(wrapper.text()).toContain('退出登录')
  })

  // 回归: 列表请求失败时 store.list 为空, 下拉显示成「还没有通知」, 看起来像真的没有
  it('通知下拉加载失败时给出重试, 不显示「还没有通知」', async () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    api.getNotifications.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountHeader()

    await wrapper.find('button[aria-label="站内通知"]').trigger('focus')
    await vi.waitFor(() => expect(wrapper.text()).toContain('通知没加载出来'))

    expect(wrapper.text()).not.toContain('还没有通知')
    expect(wrapper.findAll('button').some(b => b.text() === '点此重试')).toBe(true)
  })

  // 「全部已读」在途时原来按钮毫无变化, 连点也不知道有没有生效
  it('全部已读在途时按钮置灰并显示标记中', async () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    useNotificationStore().unreadCount = 2
    let resolve
    api.readNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountHeader()

    const btn = wrapper.findAll('button').find(b => b.text().includes('全部已读'))
    await btn.trigger('click')
    await wrapper.vm.$nextTick()

    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.text()).toContain('标记中')

    resolve({ code: 0 })
    await flushPromises()
  })

  // 通知内容是评论正文, 落库时已经做过一次 HTML 转义; 通知页会解码后再显示,
  // 头部下拉原来直接插值, 读者看到的是 &amp; 这类实体本身
  it('通知下拉里的内容按实体解码显示', () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    useNotificationStore().list = [{
      id: 1,
      is_read: true,
      type: 2,
      from_nickname: 'A',
      content: 'Tom &amp; Jerry &lt;3',
      article_id: 5,
      comment_id: 9,
      article_title: '文章',
    }]
    const wrapper = mountHeader()

    expect(wrapper.text()).toContain('Tom & Jerry <3')
    expect(wrapper.text()).not.toContain('&amp;')
  })

  // 说说通知的 article_title 是空字符串 (后端只给文章评论 join 标题),
  // 原来照样渲染一个空段落, 下拉里会多出一截空白
  it('说说通知不渲染空的文章标题行', () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    useNotificationStore().list = [{
      id: 1,
      is_read: true,
      type: 4,
      from_nickname: 'A',
      content: '评论内容',
      article_id: 3,
      comment_id: 7,
      article_title: '',
    }]
    const wrapper = mountHeader()

    expect(wrapper.text()).toContain('评论了你的说说')
    expect(wrapper.findAll('[class*="mt-0.5"]')).toHaveLength(0)
  })

  it('文章通知仍然显示标题行', () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    useNotificationStore().list = [{
      id: 1,
      is_read: true,
      type: 2,
      from_nickname: 'A',
      content: '评论内容',
      article_id: 5,
      comment_id: 9,
      article_title: '文章标题',
    }]
    const wrapper = mountHeader()

    const title = wrapper.findAll('[class*="mt-0.5"]')
    expect(title).toHaveLength(1)
    expect(title[0].text()).toBe('文章标题')
  })

  // 以前点一条通知要等「标记已读 + 重取未读数」两次往返都回来才跳转,
  // 弱网下点了像没反应。标记已读应该放后台
  it('点通知立即跳转, 不等标记已读回来', async () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    let resolveRead
    api.readNotifications.mockReset().mockImplementation(() => new Promise((r) => {
      resolveRead = r
    }))
    useNotificationStore().list = [{
      id: 1,
      is_read: false,
      type: 2,
      from_nickname: 'A',
      content: '评论内容',
      article_id: 5,
      comment_id: 9,
    }]
    const pushSpy = vi.spyOn(router, 'push')
    const wrapper = mountHeader()

    await wrapper.find('[role="button"][aria-label="A评论了你的文章的通知"]').trigger('click')

    expect(pushSpy).toHaveBeenCalledWith('/article/5?comment=9')

    resolveRead({ code: 0 })
    await flushPromises()
    pushSpy.mockRestore()
  })

  // Ctrl / Cmd / Shift+点击应该新标签打开: 以前用了 RouterLink + click.prevent,
  // 默认行为被拦掉, 只能在当前页跳
  it('按 Ctrl 点击通知在新标签打开, 当前页不跳转', async () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    useNotificationStore().list = [{
      id: 1,
      is_read: true,
      type: 2,
      from_nickname: 'A',
      content: '评论内容',
      article_id: 5,
      comment_id: 9,
    }]
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const pushSpy = vi.spyOn(router, 'push')
    const wrapper = mountHeader()

    await wrapper.find('[role="button"][aria-label="A评论了你的文章的通知"]').trigger('click', { ctrlKey: true })

    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('/article/5?comment=9'),
      '_blank',
      'noopener,noreferrer',
    )
    expect(pushSpy).not.toHaveBeenCalled()
    openSpy.mockRestore()
    pushSpy.mockRestore()
  })

  // 连点退出登录原来会弹两条「退出登录成功」
  it('连点退出登录只弹一次成功提示', async () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    window.$notify = { success: vi.fn() }
    let resolve
    api.logout.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountHeader()

    const btn = wrapper.findAll('button').find(b => b.text().includes('退出登录'))
    btn.trigger('click')
    btn.trigger('click')
    resolve({ code: 0 })
    await flushPromises()

    expect(window.$notify.success).toHaveBeenCalledTimes(1)
  })

  // 个人中心有未保存修改时退出登录: 确认框如果还能取消, 会停在
  // 「已登出但页面还在」, 表单一点就 401
  it('在个人中心退出登录时跳过未保存确认, 回到首页', async () => {
    const userStore = useUserStore()
    userStore.userInfo = { ...userStore.userInfo, id: 1 }
    userStore.loggedIn = true
    window.$notify = { success: vi.fn() }
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await router.push('/user')
    const wrapper = mountHeader()

    const btn = wrapper.findAll('button').find(b => b.text().includes('退出登录'))
    await btn.trigger('click')
    await flushPromises()

    expect(confirmSpy).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/')
    confirmSpy.mockRestore()
  })

  // 回归: 搜索/重置密码没有横幅, 顶端就是浅色内容, 白字 + 透明底看不清;
  // 也不该等滚过 60px 才变深
  it('无横幅页面导航直接使用不透明样式', async () => {
    await router.push('/search')
    const wrapper = mountHeader()

    expect(wrapper.findAll('.nav-fixed').length).toBeGreaterThan(0)
    expect(wrapper.find('.nav').exists()).toBe(false)
    await router.push('/')
  })
})
