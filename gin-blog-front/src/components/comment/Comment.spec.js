import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import api from '@/api'
import Comment from './Comment.vue'
import CommentField from './CommentField.vue'
import Paging from './Paging.vue'

// 能力开关: 默认是有后端的动态站, 单条用例切成静态站
const caps = vi.hoisted(() => ({ auth: true, comment: true, reaction: true }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))
function asStatic(fn) {
  Object.assign(caps, { auth: false, comment: false, reaction: false })
  return Promise.resolve().then(fn).finally(() => Object.assign(caps, { auth: true, comment: true, reaction: true }))
}

vi.mock('@/api', () => ({
  default: {
    getComments: vi.fn(),
    getCommentReplies: vi.fn(),
    locateComment: vi.fn(),
    saveComment: vi.fn().mockResolvedValue({ code: 0 }),
    saveLikeComment: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

// 路由可变且响应式: 站内通知点进来时 url 上会带 ?comment=xxx,
// 已经在这篇文章上时只有 query 会变, 组件不会重建
const route = reactive({ path: '/article/7', params: { id: '7' }, query: {} })
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => route,
  useRouter: () => ({
    resolve: ({ path, query }) => ({ href: `#${path}?comment=${query.comment}` }),
  }),
}))

function makeComment(id, replyCount = 0) {
  return {
    id,
    user_id: id * 10,
    content: `评论 ${id}`,
    created_at: '2026-09-01T00:00:00Z',
    like_count: 0,
    reply_count: replyCount,
    reply_list: [],
    user: { info: { nickname: `用户${id}`, avatar: '' } },
  }
}

// 用假定时器把在途的 Promise 推完
async function mountComment(comments) {
  api.getComments.mockResolvedValue({
    code: 0,
    data: { page_data: comments, total: comments.length },
  })
  // 挂到真实 body 上: 焦点相关的断言要求节点在文档里
  const wrapper = mount(Comment, { props: { type: 1 }, attachTo: document.body })
  await vi.advanceTimersByTimeAsync(900)
  await wrapper.vm.$nextTick()
  return wrapper
}

describe('前台评论列表', () => {
  // 静态站没有评论后端: 整个评论区不渲染, 不给一个发不出去的评论框
  it('没有评论能力时不渲染评论区', () => asStatic(async () => {
    const wrapper = await mountComment([makeComment(1)])
    expect(wrapper.text()).not.toContain('评论 1')
    expect(wrapper.find('textarea').exists()).toBe(false)
  }))

  // 每个组件都在 watch route.query: 用例之间不卸载的话, 后面改 query 会同时
  // 触发前面用例留下的组件去定位, 请求都记在同一个 api mock 上
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    route.query = {}
    api.getComments.mockReset()
    api.getCommentReplies.mockReset().mockResolvedValue({ code: 0, data: [] })
    api.locateComment.mockReset().mockResolvedValue({ code: 0, data: null })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // 页头的「评论数」要跟评论区一致: 列表加载 / 发完评论刷新后回传顶级评论总数
  it('评论总数加载后通知父组件', async () => {
    const wrapper = await mountComment([makeComment(1), makeComment(2)])

    expect(wrapper.emitted('countChange')?.at(-1)).toEqual([2])
  })

  // 刚发的评论显示相对时间, 完整时间放在 title 里悬停可见
  it('一周内的评论显示相对时间', async () => {
    const fresh = makeComment(1)
    fresh.created_at = new Date().toISOString()
    const wrapper = await mountComment([fresh])

    expect(wrapper.text()).toContain('刚刚')
    expect(wrapper.html()).toContain('title="')
  })

  // 通知里的 ?comment= 定位已经支持, 评论本身也给一个入口复制这条永久链接
  it('复制评论永久链接', async () => {
    const writeText = vi.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const wrapper = await mountComment([makeComment(1), makeComment(2)])

    await wrapper.findAll('button').find(b => b.text() === '复制链接').trigger('click')
    await vi.advanceTimersByTimeAsync(0)

    expect(writeText).toHaveBeenCalledTimes(1)
    const copied = writeText.mock.calls[0][0]
    expect(copied).toContain('#/article/7?comment=1')
    expect(copied.startsWith('http')).toBe(true)
    expect(window.$message.success).toHaveBeenCalledWith('评论链接已复制')
  })

  // 回归: 原来按 v-for 下标取模板 ref 数组, Vue 不保证顺序与源数组一致,
  // 点第二条评论的「回复」可能打开别人的回复框
  // 长链接 / 长单词没有空格, 评论正文的 flex 列要允许收缩, 否则整页横向滚动
  it('评论正文所在列允许收缩, 长链接不会撑破页面', async () => {
    const wrapper = await mountComment([{ ...makeComment(1), content: `https://example.com/${'a'.repeat(200)}` }])

    const content = wrapper.find('[id="comment-1"] .my-1')
    expect(content.exists()).toBe(true)
    expect(content.element.closest('.min-w-0')).not.toBeNull()
  })

  // 弱网下首屏请求还没回来时不能先显示「暂无评论」
  it('首屏加载中显示加载提示而不是暂无评论', async () => {
    let resolve
    api.getComments.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mount(Comment, { props: { type: 1 } })
    await vi.advanceTimersByTimeAsync(900)
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.listLoading).toBe(true)
    expect(wrapper.text()).toContain('评论加载中…')
    expect(wrapper.text()).not.toContain('暂无评论')

    resolve({ code: 0, data: { page_data: [makeComment(1)], total: 1 } })
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('评论 1')
  })

  // 首屏接口挂了不能显示「暂无评论」, 要能和真的没有评论区分开
  it('评论加载失败显示失败提示, 重试后恢复', async () => {
    api.getComments.mockRejectedValue(new Error('boom'))
    const wrapper = mount(Comment, { props: { type: 1 } })
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('评论没加载出来')
    expect(wrapper.text()).not.toContain('暂无评论')

    api.getComments.mockResolvedValue({ code: 0, data: { page_data: [makeComment(1)], total: 1 } })
    const retry = wrapper.findAll('button').find(b => b.text().includes('重新加载'))
    await retry.trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.loadError).toBe(false)
    expect(wrapper.text()).toContain('用户1')
  })

  // 「加载更多」失败以前被完全吞掉: 按钮原样出现, 用户以为点了没反应
  it('加载更多失败时保留已有评论并给出重试', async () => {
    api.getComments.mockResolvedValueOnce({
      code: 0,
      data: { page_data: [makeComment(1), makeComment(2)], total: 3 },
    })
    const wrapper = mount(Comment, { props: { type: 1 } })
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    api.getComments.mockRejectedValueOnce(new Error('boom'))
    await wrapper.findAll('button').find(b => b.text().includes('点击加载更多')).trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.loadMoreError).toBe(true)
    expect(wrapper.text()).toContain('加载失败，点此重试')
    expect(wrapper.text()).toContain('用户1')
    // 按钮要有按钮的样子: 以前误写成 text 属性, 只有一段裸文字, 用户找不到入口
    const retryButton = wrapper.findAll('button').find(b => b.text().includes('点此重试'))
    expect(retryButton.classes()).toContain('text-primary')

    api.getComments.mockResolvedValueOnce({
      code: 0,
      data: { page_data: [makeComment(3)], total: 3 },
    })
    await wrapper.findAll('button').find(b => b.text().includes('点此重试')).trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('用户3')
    expect(wrapper.text()).not.toContain('加载失败，点此重试')
    expect(api.getComments).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2 }))
  })

  it('点击回复只打开这条评论的回复框, 并带上正确的父评论', async () => {
    const wrapper = await mountComment([makeComment(1), makeComment(2)])

    // 顶部的评论框始终存在, 回复框还没有
    expect(wrapper.findAllComponents(CommentField)).toHaveLength(1)

    // 第二条评论的「回复」按钮
    await wrapper.findAll('button[data-action="reply"]')[1].trigger('click')

    const fields = wrapper.findAllComponents(CommentField)
    expect(fields).toHaveLength(2)
    const reply = fields[1]
    expect(reply.props('parentId')).toBe(2)
    expect(reply.props('replyUserId')).toBe(20)
    expect(reply.props('nickname')).toBe('用户2')
  })

  it('切换到另一条评论的回复框时, 上一个会关掉', async () => {
    const wrapper = await mountComment([makeComment(1), makeComment(2)])
    const buttons = wrapper.findAll('button[data-action="reply"]')

    await buttons[0].trigger('click')
    expect(wrapper.findAllComponents(CommentField)[1].props('parentId')).toBe(1)

    await buttons[1].trigger('click')
    const fields = wrapper.findAllComponents(CommentField)
    expect(fields).toHaveLength(2) // 仍然只有一个回复框
    expect(fields[1].props('parentId')).toBe(2)
  })

  // 点「回复」后光标直接在输入框里; 取消后回到刚才点的按钮, 不掉到 body
  it('回复框打开即聚焦, 取消后焦点回到「回复」按钮', async () => {
    const wrapper = await mountComment([makeComment(1)])
    const replyBtn = wrapper.find('button[data-action="reply"]')
    // jsdom 的 click 不会自动聚焦, 先模拟真实点击前按钮已有焦点
    replyBtn.element.focus()
    await replyBtn.trigger('click')

    const field = wrapper.findAllComponents(CommentField)[1]
    await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(field.find('textarea').element)

    await field.findAll('button').find(b => b.text() === '取消').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.findAllComponents(CommentField)).toHaveLength(1)
    expect(document.activeElement).toBe(replyBtn.element)
  })

  // 回归: 原来用 checkRefs[idx].style.display 直接改 DOM
  it('点击查看后隐藏「点击查看」并按回复数决定是否显示分页', async () => {
    const c1 = makeComment(1, 4) // 4 条回复: 展开后不需要分页
    const c2 = makeComment(2, 8) // 8 条回复: 展开后有分页
    const wrapper = await mountComment([c1, c2])

    expect(wrapper.findAllComponents(Paging)).toHaveLength(0)

    // 展开第二条评论的回复
    await wrapper.findAll('button[data-action="check-replies"]')[1].trigger('click')
    await wrapper.vm.$nextTick()

    expect(api.getCommentReplies).toHaveBeenCalledWith(2, { page_num: 1, page_size: 5 })
    const pagings = wrapper.findAllComponents(Paging)
    expect(pagings).toHaveLength(1)
    expect(pagings[0].props('pageTotal')).toBe(2)
    // 第二条的「点击查看」被隐藏, 第一条不受影响
    const checks = wrapper.findAll('button[data-action="check-replies"]')
    expect(checks[0].isVisible()).toBe(true)
    expect(checks[1].isVisible()).toBe(false)
  })

  it('回复分页翻页带上对应评论的 id 与页码', async () => {
    const wrapper = await mountComment([makeComment(1, 8)])
    await wrapper.find('button[data-action="check-replies"]').trigger('click')
    await wrapper.vm.$nextTick()

    api.getCommentReplies.mockClear()
    wrapper.findComponent(Paging).vm.$emit('changeCurrent', 2)
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(api.getCommentReplies).toHaveBeenCalledWith(1, { page_num: 2, page_size: 5 })
    expect(wrapper.findComponent(Paging).props('current')).toBe(2)
  })

  // 回归: 原来是 pageRefs.value[idx].current, 按下标取错组件就会刷到别人的回复
  it('提交回复后按当前页重新加载这条评论的回复', async () => {
    const wrapper = await mountComment([makeComment(1, 8)])
    await wrapper.find('button[data-action="check-replies"]').trigger('click')
    await wrapper.vm.$nextTick()
    wrapper.findComponent(Paging).vm.$emit('changeCurrent', 2)
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    await wrapper.findAll('button[data-action="reply"]')[0].trigger('click')
    api.getCommentReplies.mockClear()

    const reply = wrapper.findAllComponents(CommentField)[1]
    reply.vm.$emit('afterSubmit')
    await wrapper.vm.$nextTick()

    expect(api.getCommentReplies).toHaveBeenCalledWith(1, { page_size: 5, page_num: 2 })
  })

  // 待审核的回复不会出现在公开列表里: 回复数不能 +1, 否则「共 N 条」比实际多
  it('提交待审核回复不增加回复数', async () => {
    const comment = makeComment(1, 8)
    const wrapper = await mountComment([comment])
    await wrapper.find('button[data-action="check-replies"]').trigger('click')
    await wrapper.vm.$nextTick()

    await wrapper.findAll('button[data-action="reply"]')[0].trigger('click')
    const reply = wrapper.findAllComponents(CommentField)[1]
    reply.vm.$emit('afterSubmit', { id: 99, is_review: false })
    await wrapper.vm.$nextTick()

    expect(comment.reply_count).toBe(8)
  })

  it('公开回复仍按原逻辑增加回复数', async () => {
    const comment = makeComment(1, 8)
    const wrapper = await mountComment([comment])
    await wrapper.find('button[data-action="check-replies"]').trigger('click')
    await wrapper.vm.$nextTick()

    await wrapper.findAll('button[data-action="reply"]')[0].trigger('click')
    const reply = wrapper.findAllComponents(CommentField)[1]
    reply.vm.$emit('afterSubmit', { id: 100, is_review: true })
    await wrapper.vm.$nextTick()

    expect(comment.reply_count).toBe(9)
  })

  // 回归: 回复加载失败只在 console 里, 点了「点击查看」页面完全没反应
  it('回复加载失败显示重试, 重试成功后展开', async () => {
    api.getCommentReplies.mockRejectedValueOnce(new Error('boom'))
    const wrapper = await mountComment([makeComment(1, 8)])

    await wrapper.find('button[data-action="check-replies"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('回复没加载出来')
    expect(wrapper.findComponent(Paging).exists()).toBe(false)

    api.getCommentReplies.mockResolvedValueOnce({ code: 0, data: [] })
    await wrapper.find('button[data-action="retry-replies"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).not.toContain('回复没加载出来')
    expect(wrapper.findComponent(Paging).exists()).toBe(true)
  })

  it('回复翻页失败保留当前页, 重试回到原来想去的页码', async () => {
    const wrapper = await mountComment([makeComment(1, 8)])
    await wrapper.find('button[data-action="check-replies"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    api.getCommentReplies.mockRejectedValueOnce(new Error('boom'))
    wrapper.findComponent(Paging).vm.$emit('changeCurrent', 2)
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.findComponent(Paging).props('current')).toBe(1)
    expect(wrapper.text()).toContain('回复没加载出来')

    api.getCommentReplies.mockResolvedValueOnce({ code: 0, data: [] })
    await wrapper.find('button[data-action="retry-replies"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(api.getCommentReplies).toHaveBeenLastCalledWith(1, { page_num: 2, page_size: 5 })
    expect(wrapper.findComponent(Paging).props('current')).toBe(2)
    expect(wrapper.text()).not.toContain('回复没加载出来')
  })

  it('回复加载中不重复请求', async () => {
    let resolveReplies
    api.getCommentReplies.mockReturnValue(new Promise((resolve) => {
      resolveReplies = resolve
    }))
    const wrapper = await mountComment([makeComment(1, 8)])
    api.getCommentReplies.mockClear()

    const check = wrapper.find('button[data-action="check-replies"]')
    await check.trigger('click')
    await check.trigger('click')

    expect(api.getCommentReplies).toHaveBeenCalledTimes(1)
    expect(check.text()).toContain('加载中')

    resolveReplies({ code: 0, data: [] })
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.findComponent(Paging).exists()).toBe(true)
  })

  // 回归: 原来 "@名称" 取的是 reply.user(回复者自己), 于是 admin 回复别人也显示 "@admin"
  it('回复里的 "@名称" 显示被回复者, 回复自己时不显示', async () => {
    const root = makeComment(1, 2)
    root.reply_list = [
      // admin(user_id 99) 回复 guest(user_id 10)
      {
        id: 11,
        user_id: 99,
        reply_user_id: 10,
        content: '回复内容',
        created_at: '2026-09-01T00:00:00Z',
        like_count: 0,
        user: { info: { nickname: 'admin', avatar: '' } },
        reply_user: { info: { nickname: 'guest', avatar: '' } },
      },
      // 自己回复自己: 不该出现 "@"
      {
        id: 12,
        user_id: 99,
        reply_user_id: 99,
        content: '补充一下',
        created_at: '2026-09-01T00:00:00Z',
        like_count: 0,
        user: { info: { nickname: 'admin', avatar: '' } },
        reply_user: { info: { nickname: 'admin', avatar: '' } },
      },
    ]
    const wrapper = await mountComment([root])

    expect(wrapper.text()).toContain('@guest')
    expect(wrapper.text()).not.toContain('@admin')
  })

  // 博主标记由后端按「是不是主题作者」计算, 前端只负责展示
  it('只给博主的评论和回复显示标记', async () => {
    const root = makeComment(1, 2)
    root.is_blogger = true
    root.reply_list = [
      {
        id: 11,
        user_id: 10,
        reply_user_id: 10,
        content: '博主的回复',
        created_at: '2026-09-01T00:00:00Z',
        like_count: 0,
        is_blogger: true,
        user: { info: { nickname: '博主', avatar: '' } },
        reply_user: { info: { nickname: '游客', avatar: '' } },
      },
      {
        id: 12,
        user_id: 20,
        reply_user_id: 10,
        content: '游客的回复',
        created_at: '2026-09-01T00:00:00Z',
        like_count: 0,
        is_blogger: false,
        user: { info: { nickname: '游客', avatar: '' } },
        reply_user: { info: { nickname: '博主', avatar: '' } },
      },
    ]
    const wrapper = await mountComment([root])

    const badges = wrapper.findAll('span[data-blogger-badge]')
    expect(badges).toHaveLength(2)
  })

  // 未登录点赞: 打开登录框, 登录成功后自动补上这条评论的赞
  it('未登录点赞在登录成功后自动补上', async () => {
    const { useAppStore, useUserStore } = await import('@/store')
    api.saveLikeComment.mockResolvedValue({ code: 0 })
    const wrapper = await mountComment([makeComment(1)])
    const like = wrapper.find('button[aria-label="点赞"]')

    await like.trigger('click')
    expect(useAppStore().loginFlag).toBe(true)
    expect(api.saveLikeComment).not.toHaveBeenCalled()

    useUserStore().setLoggedIn()
    useAppStore().runAfterLogin()
    await vi.waitFor(() => expect(api.saveLikeComment).toHaveBeenCalledWith(1))
  })

  // 图标按钮没有文字, 读屏和键盘用户需要可读名称与按下状态
  it('刷新和点赞按钮有无障碍名称', async () => {
    const root = makeComment(1)
    root.like_count = 2
    const wrapper = await mountComment([root])

    expect(wrapper.find('button[aria-label="刷新评论"]').exists()).toBe(true)
    const like = wrapper.find('button[aria-label="点赞"]')
    expect(like.exists()).toBe(true)
    expect(like.attributes('aria-pressed')).toBe('false')
  })

  it('点赞请求没回来前连点只发一次, 计数只加 1', async () => {
    const { useUserStore } = await import('@/store')
    useUserStore().setLoggedIn()
    useUserStore().userInfo.id = 1
    let resolve
    api.saveLikeComment.mockReset().mockImplementation(() => new Promise(r => resolve = r))
    const wrapper = await mountComment([makeComment(1)])

    const like = wrapper.find('button[aria-label="点赞"]')
    await like.trigger('click')
    await like.trigger('click')
    expect(api.saveLikeComment).toHaveBeenCalledTimes(1)
    // 在途时按钮置灰并标 aria-busy, 否则弱网下连点像没点上
    expect(like.attributes('disabled')).toBeDefined()
    expect(like.attributes('aria-busy')).toBe('true')

    resolve({ code: 0 })
    await vi.runAllTimersAsync()
    // 点赞后按钮名称变成「取消点赞」, 计数显示在旁边的 span 里
    const liked = wrapper.find('button[aria-label="取消点赞"]')
    expect(liked.attributes('aria-pressed')).toBe('true')
    expect(liked.element.parentElement.textContent).toContain('1')
  })

  // 请求在途时退出登录, 响应回来不能把红心和计数写到已登出的页面
  it('退出登录后旧的点赞结果不改变状态', async () => {
    const { useUserStore } = await import('@/store')
    const store = useUserStore()
    store.setLoggedIn()
    store.userInfo.id = 1
    let resolve
    api.saveLikeComment.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = await mountComment([makeComment(1)])
    window.$message.success.mockClear()

    const like = wrapper.find('button[aria-label="点赞"]')
    const pending = like.trigger('click')
    store.resetLoginState()
    resolve({ code: 0 })
    await pending
    await vi.runAllTimersAsync()

    const button = wrapper.find('button[aria-label="点赞"]')
    expect(button.attributes('aria-pressed')).toBe('false')
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  // 资料还没回来时 userId 是 '': 点赞成功不能被当成「换了账号」丢掉
  it('资料未返回时点赞, 成功结果照常更新', async () => {
    const { useUserStore } = await import('@/store')
    const store = useUserStore()
    store.userInfo = { id: '', articleLikeSet: [], commentLikeSet: [] }
    store.setLoggedIn()
    let resolve
    api.saveLikeComment.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = await mountComment([makeComment(1)])
    window.$message.success.mockClear()

    const like = wrapper.find('button[aria-label="点赞"]')
    const pending = like.trigger('click')
    // 点赞请求在途时资料才回来
    store.userInfo = { id: 7, articleLikeSet: [], commentLikeSet: [] }
    resolve({ code: 0 })
    await pending
    await vi.runAllTimersAsync()

    const liked = wrapper.find('button[aria-label="取消点赞"]')
    expect(liked.attributes('aria-pressed')).toBe('true')
    expect(liked.element.parentElement.textContent).toContain('1')
    expect(window.$message.success).toHaveBeenCalledWith('已点赞')
  })

  it('评论头像带昵称作为替代文字', async () => {
    const wrapper = await mountComment([makeComment(1)])
    const img = wrapper.find('#comment-1 img')
    expect(img.attributes('alt')).toBe('用户1的头像')
    // 非正方形头像不再被拉扁: 统一裁成圆形
    expect(img.classes()).toEqual(expect.arrayContaining(['rounded-full', 'object-cover']))
  })

  // 站内通知点进来: 目标评论可能在第二页往后, 要自动翻到它
  it('带 ?comment= 时翻页找到那条回复, 滚过去并高亮', async () => {
    route.query = { comment: '22' }
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView

    const second = makeComment(3, 1)
    second.reply_list = [{
      id: 22,
      user_id: 99,
      reply_user_id: 30,
      content: '通知里的那条回复',
      created_at: '2026-09-01T00:00:00Z',
      like_count: 0,
      user: { info: { nickname: 'admin', avatar: '' } },
      reply_user: { info: { nickname: 'guest', avatar: '' } },
    }]

    api.getComments
      .mockResolvedValueOnce({ code: 0, data: { page_data: [makeComment(1), makeComment(2)], total: 3 } })
      .mockResolvedValueOnce({ code: 0, data: { page_data: [second], total: 3 } })

    // 定位靠 document.getElementById, 必须真的挂到页面上
    const wrapper = mount(Comment, { props: { type: 1 }, attachTo: document.body })
    await vi.advanceTimersByTimeAsync(900) // 第一页
    await vi.advanceTimersByTimeAsync(900) // 第二页
    await wrapper.vm.$nextTick()

    expect(api.getComments).toHaveBeenCalledTimes(2)
    expect(scrollIntoView).toHaveBeenCalled()
    expect(wrapper.find('#comment-22').classes()).toContain('ring-primary/40')

    // 高亮几秒后自己褪去, 不然一直挂着很吵
    await vi.advanceTimersByTimeAsync(4100)
    expect(wrapper.find('#comment-22').classes()).not.toContain('ring-primary/40')
    // 挂到 document 上的组件不卸载, 后面的用例改 route.query 会再触发它的定位,
    // 把请求记到同一个 api mock 上
    wrapper.unmount()
  })

  // 定位接口直接告诉前台目标在第几页: 一次并发补齐, 不用一页页等
  it('定位接口给出页码时直接补到目标页, 不逐页翻', async () => {
    route.query = { comment: '28' }
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView

    api.getComments.mockImplementation(({ page_num }) => Promise.resolve({
      code: 0,
      // 顶级评论按 id 倒序, 每页一条便于断言
      data: { page_data: [makeComment(30 - page_num)], total: 22 },
    }))
    api.locateComment.mockResolvedValue({
      code: 0,
      data: { top_page_num: 3, parent_id: 0, page_num: 0 },
    })

    const wrapper = mount(Comment, { props: { type: 1 }, attachTo: document.body })
    await vi.advanceTimersByTimeAsync(900)
    await wrapper.vm.$nextTick()

    // 首屏第 1 页, 定位后把第 2、3 页一起拉回来
    expect(api.getComments.mock.calls.map(([p]) => p.page_num)).toEqual([1, 2, 3])
    expect(wrapper.find('#comment-28').classes()).toContain('ring-primary/40')
    expect(scrollIntoView).toHaveBeenCalled()
    wrapper.unmount()
  })

  // 回归: 4 秒内连续定位两条评论, 第一条的计时器到点会把第二条的高亮提前清掉
  it('连续定位时旧高亮计时器不会清掉新目标', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    api.getComments.mockResolvedValue({
      code: 0,
      data: { page_data: [makeComment(1), makeComment(2)], total: 2 },
    })
    const wrapper = mount(Comment, { props: { type: 1 }, attachTo: document.body })
    await vi.advanceTimersByTimeAsync(900)
    await wrapper.vm.$nextTick()

    await wrapper.vm.locateComment(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.find('#comment-1').classes()).toContain('ring-primary/40')

    await wrapper.vm.locateComment(2)
    // 距第一条已 4.1s: 旧计时器没清的话会在这里把新目标的高亮抹掉
    await vi.advanceTimersByTimeAsync(3100)
    expect(wrapper.find('#comment-2').classes()).toContain('ring-primary/40')

    // 新目标自己的 4s 结束后照常褪去
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.find('#comment-2').classes()).not.toContain('ring-primary/40')
    wrapper.unmount()
  })

  // 顶级评论只预带最新 3 条回复, 通知指向更早的回复时翻顶级评论页永远找不到;
  // 定位接口告诉我们是哪个评论、第几页, 展开那一页后再滚过去
  it('目标回复不在预览里时按定位接口展开对应页', async () => {
    route.query = { comment: '42' }
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView

    const makeReply = id => ({
      id,
      user_id: 99,
      reply_user_id: 10,
      content: `回复 ${id}`,
      created_at: '2026-09-01T00:00:00Z',
      like_count: 0,
      user: { info: { nickname: 'admin', avatar: '' } },
      reply_user: { info: { nickname: 'guest', avatar: '' } },
    })

    const root = makeComment(1, 6)
    root.reply_list = [makeReply(47), makeReply(46), makeReply(45)]
    api.getComments.mockResolvedValue({ code: 0, data: { page_data: [root], total: 1 } })
    api.locateComment.mockResolvedValue({ code: 0, data: { parent_id: 1, page_num: 2 } })
    api.getCommentReplies.mockResolvedValue({
      code: 0,
      data: [makeReply(44), makeReply(43), makeReply(42), makeReply(41), makeReply(40)],
    })

    const wrapper = mount(Comment, { props: { type: 1 }, attachTo: document.body })
    await vi.advanceTimersByTimeAsync(900)
    await wrapper.vm.$nextTick()

    expect(api.locateComment).toHaveBeenCalledWith(42, { page_size: 5, top_page_size: 10 })
    expect(api.getCommentReplies).toHaveBeenCalledWith(1, { page_size: 5, page_num: 2 })
    expect(scrollIntoView).toHaveBeenCalled()
    expect(wrapper.find('#comment-42').classes()).toContain('ring-primary/40')
    wrapper.unmount()
  })

  // 评论被删 / 没审核时定位接口返回空: 安静放弃, 不再继续发请求
  it('定位接口找不到目标时放弃展开, 不报错', async () => {
    route.query = { comment: '42' }
    api.getComments.mockResolvedValue({ code: 0, data: { page_data: [makeComment(1)], total: 1 } })

    const wrapper = mount(Comment, { props: { type: 1 } })
    await vi.advanceTimersByTimeAsync(900)
    await wrapper.vm.$nextTick()

    expect(api.locateComment).toHaveBeenCalledWith(42, { page_size: 5, top_page_size: 10 })
    expect(api.getCommentReplies).not.toHaveBeenCalled()
  })

  it('目标 id 不存在时停止翻页, 不报错', async () => {
    route.query = { comment: '999' }
    api.getComments.mockResolvedValue({
      code: 0,
      data: { page_data: [makeComment(1)], total: 1 },
    })

    const wrapper = mount(Comment, { props: { type: 1 } })
    await vi.advanceTimersByTimeAsync(900)
    await wrapper.vm.$nextTick()

    // 已经加载完全部评论, 不再继续请求
    expect(api.getComments).toHaveBeenCalledTimes(1)
    expect(wrapper.find('#comment-1').classes()).not.toContain('ring-primary/40')
  })

  // 回归: 已经在这篇文章页上时点通知, 只有 query 变, 组件不会重建,
  // 原来只在 onMounted 里定位, 表现就是"点了没反应"
  it('已在本页时 query 变化也会重新定位', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView

    const root = makeComment(1, 1)
    root.reply_list = [{
      id: 33,
      user_id: 99,
      reply_user_id: 10,
      content: '同一篇文章里的回复',
      created_at: '2026-09-01T00:00:00Z',
      like_count: 0,
      user: { info: { nickname: 'admin', avatar: '' } },
      reply_user: { info: { nickname: 'guest', avatar: '' } },
    }]
    api.getComments.mockResolvedValue({ code: 0, data: { page_data: [root], total: 1 } })

    const wrapper = mount(Comment, { props: { type: 1 }, attachTo: document.body })
    await vi.advanceTimersByTimeAsync(900)
    await wrapper.vm.$nextTick()
    expect(scrollIntoView).not.toHaveBeenCalled()

    // 模拟点通知: 路径没变, 只加了 ?comment=33
    route.query = { comment: '33' }
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(scrollIntoView).toHaveBeenCalled()
    expect(wrapper.find('#comment-33').classes()).toContain('ring-primary/40')
    wrapper.unmount()
  })

  it('接口一回来就显示评论, 不再人为等 0.8s', async () => {
    api.getComments.mockResolvedValue({ code: 0, data: { page_data: [makeComment(1)], total: 1 } })
    const wrapper = mount(Comment, { props: { type: 1 } })
    await vi.advanceTimersByTimeAsync(0)
    expect(wrapper.text()).toContain('评论 1')
  })

  // 刷新/发评论后列表只带 3 条回复预览: 旧的展开状态不清掉,
  // 展开过的评论会只剩 3 条且没有「点击查看」入口
  it('刷新列表时清掉回复展开状态', async () => {
    const wrapper = await mountComment([makeComment(1, 4)])
    const id = wrapper.vm.commentList[0].id
    wrapper.vm.expandedIds.add(id)
    wrapper.vm.replyPages[id] = 2
    await wrapper.vm.$nextTick()

    wrapper.vm.reloadComments()
    await vi.advanceTimersByTimeAsync(0)

    expect(wrapper.vm.expandedIds.has(id)).toBe(false)
    expect(wrapper.vm.replyPages[id]).toBeUndefined()
    expect(wrapper.text()).toContain('点击查看')
  })

  // 回归: 刷新时「点击查看」的请求还在途。它持有的是刷新前的 comment 对象,
  // 晚回来会把新列表里同 id 的评论标成已展开; 新对象只有 3 条预览,
  // 「点击查看」又被藏掉, 多出来的回复在当前页面没有入口
  it('刷新列表后晚到的回复响应不再把新列表标成已展开', async () => {
    const wrapper = await mountComment([makeComment(1, 5)])
    let resolveReplies
    api.getCommentReplies.mockReset().mockImplementationOnce(() => new Promise((r) => {
      resolveReplies = r
    }))

    const oldComment = wrapper.vm.commentList[0]
    const pending = wrapper.vm.checkReplies(oldComment)

    // 刷新: 列表换成新的 comment 对象, 只带 3 条回复预览
    api.getComments.mockResolvedValue({ code: 0, data: { page_data: [makeComment(1, 5)], total: 1 } })
    wrapper.vm.reloadComments()
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    resolveReplies({ code: 0, data: [{ id: 101 }, { id: 102 }, { id: 103 }, { id: 104 }, { id: 105 }] })
    await pending
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.expandedIds.has(1)).toBe(false)
    expect(wrapper.vm.replyPages[1]).toBeUndefined()
    expect(wrapper.text()).toContain('点击查看')
  })

  // 定位评论时接口一直失败: 不能对同一页重试 10 次、连弹 10 条错误提示
  it('定位评论时加载失败就停止, 不重复请求同一页', async () => {
    const wrapper = await mountComment([makeComment(1)])
    wrapper.vm.commentCount = 30
    api.getComments.mockClear()
    api.getComments.mockRejectedValue(new Error('boom'))

    await wrapper.vm.locateComment(99)
    await vi.advanceTimersByTimeAsync(0)

    expect(api.getComments).toHaveBeenCalledTimes(1)
  })

  it('「加载更多」在途时刷新列表, 旧的那页不会被追加进来', async () => {
    const wrapper = await mountComment([makeComment(1)])

    let resolveMore
    api.getComments
      .mockImplementationOnce(() => new Promise((r) => { resolveMore = r }))
      .mockResolvedValueOnce({ code: 0, data: { page_data: [makeComment(5), makeComment(1)], total: 2 } })

    wrapper.vm.getComments() // 加载第 2 页, 还没回来
    wrapper.vm.reloadComments() // 提交评论后回到第一页
    await vi.advanceTimersByTimeAsync(0)

    resolveMore({ code: 0, data: { page_data: [makeComment(9)], total: 2 } })
    await vi.advanceTimersByTimeAsync(0)

    expect(wrapper.vm.commentList.map(c => c.id)).toEqual([5, 1])
    expect(wrapper.vm.listLoading).toBe(false)
  })

  it('连点回复页码时, 慢回来的旧页不会盖掉新页', async () => {
    const wrapper = await mountComment([makeComment(1, 20)])
    const comment = wrapper.vm.commentList[0]

    let resolveOld
    const reply = id => ({ ...makeComment(id), user_id: id })
    api.getCommentReplies
      .mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
      .mockResolvedValueOnce({ code: 0, data: [reply(30)] })

    const old = wrapper.vm.changeReplyCurrent(comment, 2)
    await wrapper.vm.changeReplyCurrent(comment, 3)
    resolveOld({ code: 0, data: [reply(20)] })
    await old

    expect(wrapper.vm.commentList[0].reply_list.map(r => r.id)).toEqual([30])
  })
})
