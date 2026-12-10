import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import api from '@/api'
import { useTagStore } from '@/store'
import ArticleWrite from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getCategoryOption: vi.fn().mockResolvedValue({ code: 0, data: [] }),
    getConfig: vi.fn().mockResolvedValue({ code: 0, data: { website_name: '示例博客' } }),
    getTagOption: vi.fn().mockResolvedValue({ code: 0, data: [] }),
    getArticleById: vi.fn(),
    saveOrUpdateArticle: vi.fn().mockResolvedValue({ code: 0 }),
    getArticleRevisions: vi.fn().mockResolvedValue({ code: 0, data: [] }),
    getArticleRevision: vi.fn().mockResolvedValue({ code: 0, data: {} }),
    restoreArticleRevision: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

const routeState = reactive({ params: {}, query: {}, path: '/article/write', name: '修改文章', fullPath: '/article/write' })
const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => routerMock,
}))

vi.mock('md-editor-v3', () => ({ config: vi.fn(), MdEditor: { name: 'MdEditor', props: ['modelValue', 'theme'], template: '<div />' } }))

// 每个用例结束都卸载: 页面会在 window 上挂 beforeunload, 留着会串到别的用例
const mounted = []
function mountPage() {
  const wrapper = mount(ArticleWrite, {
    global: {
      stubs: {
        CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
        UploadOne: true,
        CrudModal: true,
      },
    },
  })
  mounted.push(wrapper)
  return wrapper
}

describe('写文章', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    routeState.params = {}
    routeState.name = '修改文章'
    routeState.fullPath = '/article/write'
    routeState.path = '/article/write'
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    window.$loadingBar = { start: vi.fn(), finish: vi.fn(), error: vi.fn() }
    window.$dialog = { warning: vi.fn() }
    localStorage.clear()
  })

  afterEach(() => {
    mounted.splice(0).forEach(w => w.unmount())
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('新建时 tag_names 是数组, watcher 不会抛 TypeError', async () => {
    // 回归 A5: 新建分支重置表单时漏了 tag_names,
    // watch(() => formModel.tag_names) 紧接着 newVal.includes(...) 就会炸
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    expect(wrapper.vm.formModel.tag_names).toEqual([])
    expect(wrapper.vm.formModel.category_name).toBe('')

    // 触发 watcher, 不应抛错
    wrapper.vm.formModel.tag_names = ['Go']
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.formModel.tag_names).toEqual(['Go'])
  })

  // 专栏和序号存在文章上, 编辑时也要进表单并参与「未保存」判断
  it('专栏和序号随文章载入, 修改后视为未保存', async () => {
    routeState.params = { id: '9' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: {
        id: 9,
        title: '系列文章',
        content: '正文',
        type: 1,
        status: 1,
        series: 'Go 进阶',
        series_order: 2,
        tags: [],
        category: null,
      },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.series).toBe('Go 进阶'))

    expect(wrapper.vm.formModel.series_order).toBe(2)
    expect(wrapper.vm.isDirty).toBe(false)

    wrapper.vm.formModel.series_order = 3
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.isDirty).toBe(true)
  })

  // 详情拉不下来时不能留一个空编辑器: 看着像正文被清空, 保存还可能新建一篇
  it('编辑时加载失败显示失败提示, 重试后恢复', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('文章没加载出来')
    expect(wrapper.findComponent({ name: 'MdEditor' }).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('输入文章标题')

    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '恢复的文章', content: '# 正文', category: null, tags: [], status: 3 },
    })
    const retry = wrapper.findAll('button').find(b => b.text().includes('重新加载'))
    await retry.trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))

    expect(wrapper.vm.formModel.title).toBe('恢复的文章')
    expect(wrapper.findComponent({ name: 'MdEditor' }).exists()).toBe(true)
  })

  // 详情没回来前不能渲染空编辑器: 输入的内容会被晚到的详情覆盖,
  // 而且此时 formModel 里没有 id, 点「保存草稿」会新建一篇重复草稿
  it('详情没回来时不渲染编辑器, 保存草稿不会新建重复文章', async () => {
    routeState.params = { id: '4' }
    let resolveGet
    api.getArticleById.mockImplementation(() => new Promise((resolve) => {
      resolveGet = resolve
    }))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.vm.loadingArticle).toBe(true)
    expect(wrapper.text()).toContain('文章加载中')
    expect(wrapper.findComponent({ name: 'MdEditor' }).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('输入文章标题')

    await wrapper.vm.handleDraft()
    expect(api.saveOrUpdateArticle).not.toHaveBeenCalled()

    resolveGet({ code: 0, data: { id: 4, title: '加载好了', content: '', category: null, tags: [] } })
    await vi.waitFor(() => expect(wrapper.vm.loadingArticle).toBe(false))
    expect(wrapper.vm.formModel.title).toBe('加载好了')
    expect(wrapper.findComponent({ name: 'MdEditor' }).exists()).toBe(true)
  })

  // 上一次的详情晚回来不能覆盖当前文章 (快速切换文章 / 重试后旧请求才返回)
  it('多次加载文章时只认最后一次请求', async () => {
    routeState.params = { id: '1' }
    const resolvers = []
    api.getArticleById.mockImplementation(() => new Promise((resolve) => {
      resolvers.push(resolve)
    }))
    const wrapper = mountPage()
    await flushPromises()

    // 第一次请求还挂着时切到另一篇, 再发一次
    routeState.params = { id: '2' }
    const second = wrapper.vm.getArticleInfo()

    resolvers[1]({ code: 0, data: { id: 2, title: '第二篇', content: '', category: null, tags: [] } })
    await second
    resolvers[0]({ code: 0, data: { id: 1, title: '第一篇', content: '', category: null, tags: [] } })
    await flushPromises()

    expect(wrapper.vm.formModel.title).toBe('第二篇')
  })

  // KeepAlive 首次显示时 onMounted 和 onActivated 都会触发, 原来会请求两次详情
  it('keep-alive 下首次显示只请求一次详情, 再次激活才重新拉取', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: 'A', content: '', category: null, tags: [] },
    })
    const Host = {
      components: { ArticleWrite },
      template: '<KeepAlive><ArticleWrite v-if="show" /></KeepAlive>',
      data: () => ({ show: true }),
    }
    const wrapper = mount(Host, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          UploadOne: true,
          CrudModal: true,
        },
      },
    })
    mounted.push(wrapper)
    await flushPromises()
    expect(api.getArticleById).toHaveBeenCalledTimes(1)

    wrapper.vm.show = false
    await flushPromises()
    wrapper.vm.show = true
    await flushPromises()
    expect(api.getArticleById).toHaveBeenCalledTimes(2)
  })

  it('编辑导入的草稿(无分类无标签)不会崩', async () => {
    // 同 A1 的根因: category 为 null
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: 'e2e-import', content: '# x', category: null, tags: [], status: 3 },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('e2e-import'))

    expect(wrapper.vm.formModel.tag_names).toEqual([])
    expect(wrapper.vm.formModel.category_name).toBe('')
  })

  it('保存草稿不校验分类标签, 以草稿状态保存并换成编辑地址', async () => {
    api.saveOrUpdateArticle.mockResolvedValue({ code: 0, data: { id: 12 } })
    routerMock.replace.mockClear()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '   '
    wrapper.vm.formModel.content = '还没写完'
    await wrapper.vm.handleDraft()

    expect(api.saveOrUpdateArticle).toHaveBeenCalledWith(expect.objectContaining({
      content: '还没写完',
      status: 3,
      title: '无标题草稿',
    }))
    // 保存完路由换成编辑地址, 第二次保存不会再新建一篇
    expect(routerMock.replace).toHaveBeenCalledWith('/article/write/12')
    expect(wrapper.vm.formModel.id).toBe(12)
    // 表单里的发布形式不受影响, 之后再点发布仍然是公开
    expect(wrapper.vm.formModel.status).toBe(1)
  })

  // 草稿保存失败时不能把占位标题留在表单里: 用户看到标题被莫名改掉,
  // 再点「发布文章」就会按「无标题草稿」发布
  it('保存草稿失败时不动表单里的标题', async () => {
    api.saveOrUpdateArticle.mockRejectedValueOnce(new Error('boom'))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '   '
    await wrapper.vm.handleDraft()

    expect(wrapper.vm.formModel.title).toBe('   ')
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  // 回归: 请求在途时用户输入了标题, 晚到的响应不能拿请求里的「无标题草稿」
  // 覆盖掉刚输入的标题, 否则用户以为保存的是新标题, 实际又被改回去
  it('保存草稿期间输入的标题不会被占位标题覆盖', async () => {
    let resolveSave
    api.saveOrUpdateArticle.mockImplementationOnce(() => new Promise((r) => {
      resolveSave = r
    }))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '   '
    const pending = wrapper.vm.handleDraft()
    await vi.waitFor(() => expect(resolveSave).toBeTruthy())

    wrapper.vm.formModel.title = '刚输入的标题'
    resolveSave({ code: 0, data: { id: 13 } })
    await pending

    expect(wrapper.vm.formModel.title).toBe('刚输入的标题')
    // 库里存的是占位标题, 实时表单和已保存基准不一致, 离开时仍要提示未保存
    expect(wrapper.vm.isDirty).toBe(true)
  })

  // 回归: 草稿保存期间用户切到文章列表, 晚到的响应不能再把他拽回编辑页,
  // 也不能把列表页的标签删掉
  it('保存期间离开编辑页后晚到的响应不再跳回编辑页', async () => {
    let resolveSave
    api.saveOrUpdateArticle.mockImplementationOnce(() => new Promise((r) => {
      resolveSave = r
    }))
    routerMock.replace.mockClear()
    const tagStore = useTagStore()
    const removeTag = vi.spyOn(tagStore, 'removeTag').mockImplementation(() => {})

    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    const pending = wrapper.vm.handleDraft()
    await vi.waitFor(() => expect(resolveSave).toBeTruthy())

    // 用户已经切到文章列表
    routeState.name = '文章列表'
    routeState.path = '/article/list'
    routeState.fullPath = '/article/list'

    resolveSave({ code: 0, data: { id: 13 } })
    await pending

    expect(routerMock.replace).not.toHaveBeenCalled()
    expect(removeTag).not.toHaveBeenCalled()
  })

  // 页面在 KeepAlive 里, watcher 离开后仍然存活: 不判断当前路由的话,
  // 之后每次切页都会把目标页重挂载一遍 (白闪、重新请求、状态被重置)
  it('离开写文章页后路由切换不再触发整页刷新', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '文章', content: '# x', category: null, tags: [], status: 1 },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('文章'))

    const tagStore = useTagStore()
    const reload = vi.spyOn(tagStore, 'reloadTag').mockResolvedValue()

    // 切到文章列表: 已经不在写文章页, 不能再刷新
    routeState.name = '文章列表'
    routeState.fullPath = '/article/list'
    await flushPromises()
    expect(reload).not.toHaveBeenCalled()

    // 回到写文章页切另一篇: 仍要刷新, 否则表单停在上一篇的内容
    routeState.name = '修改文章'
    routeState.fullPath = '/article/write/5'
    await flushPromises()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  // 草稿的 status=3 不在「公开 / 私密」里, 打开发布弹窗时原来一个都不选中,
  // 不点就直接保存会继续按草稿存, 却提示成功
  it('草稿点发布默认选公开', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '草稿标题'
    wrapper.vm.formModel.content = '正文'
    wrapper.vm.formModel.status = 3
    wrapper.vm.handlePublish()

    expect(wrapper.vm.publishStatus).toBe(1)
    expect(wrapper.vm.modalVisible).toBe(true)

    // 私密草稿仍然默认私密
    wrapper.vm.modalVisible = false
    wrapper.vm.formModel.status = 2
    wrapper.vm.handlePublish()
    expect(wrapper.vm.publishStatus).toBe(2)
  })

  // 定时发布: 带上未来时间存成 status=4; 编辑已定时的文章时回填原时间
  it('定时发布保存未来时间, 再改公开时清空', async () => {
    api.saveOrUpdateArticle.mockResolvedValue({ code: 0, data: { id: 22 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '定时标题'
    wrapper.vm.formModel.content = '正文'
    wrapper.vm.handlePublish()
    wrapper.vm.publishStatus = 4
    const when = Date.now() + 3600_000
    wrapper.vm.publishAt = when
    wrapper.vm.formRef = { validate: cb => cb(null) }
    await wrapper.vm.handleSave()

    expect(api.saveOrUpdateArticle).toHaveBeenCalledWith(expect.objectContaining({
      status: 4,
      publish_at: new Date(when).toISOString(),
    }))

    // 已定时的文章再打开发布弹窗: 保持定时并回填时间
    wrapper.vm.formModel.publish_at = new Date(when).toISOString()
    wrapper.vm.handlePublish()
    expect(wrapper.vm.publishStatus).toBe(4)
    expect(wrapper.vm.publishAt).toBe(when)

    // 改成公开后不能再带旧的排期
    api.saveOrUpdateArticle.mockClear()
    wrapper.vm.publishStatus = 1
    wrapper.vm.formRef = { validate: cb => cb(null) }
    await wrapper.vm.handleSave()
    expect(api.saveOrUpdateArticle).toHaveBeenCalledWith(expect.objectContaining({
      status: 1,
      publish_at: null,
    }))
  })

  it('定时发布没选时间或时间已过去时不提交', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '定时标题'
    wrapper.vm.formModel.content = '正文'
    wrapper.vm.handlePublish()
    wrapper.vm.publishStatus = 4
    wrapper.vm.formRef = { validate: cb => cb(null) }

    wrapper.vm.publishAt = null
    await wrapper.vm.handleSave()
    expect(api.saveOrUpdateArticle).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('请选择定时发布时间')

    wrapper.vm.publishAt = Date.now() - 60_000
    await wrapper.vm.handleSave()
    expect(api.saveOrUpdateArticle).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('定时发布时间必须晚于当前时间')
  })

  // 回归: 正文为空时以前直接打开发布弹窗, 保存后返回一长串
  // "Field validation for 'Content' failed"; 保存草稿则整个失败
  it('正文为空时不打开发布弹窗', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '只有标题'
    wrapper.vm.formModel.content = '   '
    wrapper.vm.handlePublish()

    expect(wrapper.vm.modalVisible).toBe(false)
    expect(window.$message.info).toHaveBeenCalledWith('请输入正文')
  })

  // 新文章发布后要把 id 写回表单: 否则关闭标签失败留在编辑器里, 再点发布会新建第二篇
  it('发布成功后写回新文章 id, 按选中的发布形式保存', async () => {
    api.saveOrUpdateArticle.mockResolvedValue({ code: 0, data: { id: 21 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '草稿标题'
    wrapper.vm.formModel.content = '正文'
    wrapper.vm.formModel.status = 3
    wrapper.vm.handlePublish()
    wrapper.vm.formRef = { validate: cb => cb(null) }
    await wrapper.vm.handleSave()

    expect(api.saveOrUpdateArticle).toHaveBeenCalledWith(expect.objectContaining({ status: 1 }))
    expect(wrapper.vm.formModel.id).toBe(21)
  })

  // 校验回调是异步的: 连点「确定」以前两个回调都会往下走, 新建出两篇一样的文章
  it('确认发布连点只提交一次', async () => {
    api.saveOrUpdateArticle.mockResolvedValue({ code: 0, data: { id: 21 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())
    wrapper.vm.formModel.title = '标题'
    const callbacks = []
    wrapper.vm.formRef = { validate: cb => callbacks.push(cb) }

    const first = wrapper.vm.handleSave()
    const second = wrapper.vm.handleSave()
    expect(wrapper.vm.btnLoading).toBe(true)
    // 第二次点击不应该再进入校验, 否则两个回调都会各自保存一次
    expect(callbacks).toHaveLength(1)
    callbacks[0](null)
    await Promise.all([first, second])
    await vi.waitFor(() => expect(api.saveOrUpdateArticle).toHaveBeenCalled())

    expect(api.saveOrUpdateArticle).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.btnLoading).toBe(false)
  })

  // 回归: 发布保存期间用户切到文章列表, 晚到的响应不能把列表页的标签关掉,
  // 更不能触发 removeTag 的相邻标签跳转把人弹走
  it('发布期间离开编辑页后晚到的响应不动当前页面标签', async () => {
    let resolveSave
    api.saveOrUpdateArticle.mockImplementationOnce(() => new Promise((r) => {
      resolveSave = r
    }))
    const tagStore = useTagStore()
    const removeTag = vi.spyOn(tagStore, 'removeTag').mockImplementation(() => {})

    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '标题'
    wrapper.vm.formModel.content = '正文'
    wrapper.vm.handlePublish()
    wrapper.vm.formRef = { validate: cb => cb(null) }
    const pending = wrapper.vm.handleSave()
    await vi.waitFor(() => expect(resolveSave).toBeTruthy())

    // 用户在保存返回前退回了文章列表
    routeState.name = '文章列表'
    routeState.path = '/article/list'
    routeState.fullPath = '/article/list'

    resolveSave({ code: 0, data: { id: 4 } })
    await pending

    expect(removeTag).not.toHaveBeenCalled()
  })

  it('编辑已有草稿时保存不跳转', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '草稿', content: '正文', category: null, tags: [], status: 3 },
    })
    api.saveOrUpdateArticle.mockResolvedValue({ code: 0, data: { id: 4 } })
    routerMock.replace.mockClear()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('草稿'))
    await wrapper.vm.handleDraft()

    expect(api.saveOrUpdateArticle).toHaveBeenCalledWith(expect.objectContaining({ id: 4, status: 3 }))
    expect(routerMock.replace).not.toHaveBeenCalled()
  })

  // 浏览器崩溃 / 刷新时, 编辑中的内容也要能找回来
  it('编辑中的内容会落到本地草稿, 重新打开可以恢复或丢弃', async () => {
    routeState.params = {}
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '写了一半'
    wrapper.vm.formModel.content = '正文一半'
    wrapper.vm.flushDraft()
    expect(JSON.parse(localStorage.getItem('gvb-article-draft:new')).form.title).toBe('写了一半')

    const again = mountPage()
    await vi.waitFor(() => expect(window.$dialog.warning).toHaveBeenCalledTimes(1))
    const options = window.$dialog.warning.mock.calls[0][0]
    expect(options.title).toContain('本地草稿')
    expect(options.content).toContain('保存于')
    options.onPositiveClick()
    await again.vm.$nextTick()
    expect(again.vm.formModel.title).toBe('写了一半')

    // 丢弃: 存储清掉, 下次不再问
    localStorage.setItem('gvb-article-draft:new', JSON.stringify({ savedAt: Date.now(), form: { title: '想丢弃的' } }))
    mountPage()
    await vi.waitFor(() => expect(window.$dialog.warning).toHaveBeenCalledTimes(2))
    window.$dialog.warning.mock.calls[1][0].onNegativeClick()
    expect(localStorage.getItem('gvb-article-draft:new')).toBeNull()
  })

  // 服务端已经比草稿新 (比如在另一台设备保存过), 旧草稿不该再弹窗
  it('服务端比本地草稿新时不再提示并清掉草稿', async () => {
    routeState.params = { id: '4' }
    localStorage.setItem('gvb-article-draft:4', JSON.stringify({
      savedAt: Date.parse('2026-12-01T00:00:00Z'),
      form: { title: '旧草稿' },
    }))
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '服务端', content: 'x', updated_at: '2026-12-02T00:00:00Z', category: null, tags: [], status: 3 },
    })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('服务端'))
    expect(window.$dialog.warning).not.toHaveBeenCalled()
    expect(localStorage.getItem('gvb-article-draft:4')).toBeNull()
  })

  it('保存成功后本地草稿被清掉', async () => {
    routeState.params = {}
    localStorage.setItem('gvb-article-draft:new', JSON.stringify({ savedAt: Date.now(), form: { title: '草稿' } }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(window.$dialog.warning).toHaveBeenCalled())

    api.saveOrUpdateArticle.mockResolvedValue({ code: 0, data: { id: 5 } })
    wrapper.vm.formModel.title = '正式标题'
    await wrapper.vm.handleDraft()

    expect(localStorage.getItem('gvb-article-draft:new')).toBeNull()
    expect(localStorage.getItem('gvb-article-draft:5')).toBeNull()
  })

  // 历史版本: 列出来、预览正文、回滚后重新拉文章
  it('编辑文章时能查看历史版本并回滚', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '草稿', content: '当前正文', category: null, tags: [], status: 3 },
    })
    api.getArticleRevisions.mockResolvedValue({
      code: 0,
      data: [{ id: 7, article_id: 4, title: '旧版', created_at: '2026-12-01T10:00:00.000Z' }],
    })
    api.getArticleRevision.mockResolvedValue({ code: 0, data: { id: 7, content: '旧正文' } })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('草稿'))

    await wrapper.vm.openRevisions()
    expect(wrapper.vm.revisions).toHaveLength(1)
    expect(wrapper.vm.selectedRevision.content).toBe('旧正文')

    await wrapper.vm.handleRestore()
    expect(api.restoreArticleRevision).toHaveBeenCalledWith(7)
    expect(window.$message.success).toHaveBeenCalledWith('已恢复到该版本')
  })

  // 历史版本可以和编辑器里的当前正文逐行对比: 看回滚会带来/丢掉哪些行
  it('历史版本可以和当前正文逐行对比', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '草稿', content: '一\n二\n三', category: null, tags: [], status: 3 },
    })
    api.getArticleRevisions.mockResolvedValue({
      code: 0,
      data: [{ id: 7, article_id: 4, title: '旧版', created_at: '2026-12-01T10:00:00.000Z' }],
    })
    api.getArticleRevision.mockResolvedValue({ code: 0, data: { id: 7, content: '一\n旧二\n三' } })

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('草稿'))

    await wrapper.vm.openRevisions()
    expect(wrapper.vm.revisionView).toBe('content')

    wrapper.vm.revisionView = 'diff'
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.revisionDiff).toEqual([
      { type: 'same', text: '一' },
      { type: 'del', text: '旧二' },
      { type: 'add', text: '二' },
      { type: 'same', text: '三' },
    ])
    expect(document.body.textContent).toContain('与当前对比')

    // 编辑器里继续改, 对比结果跟着变
    wrapper.vm.formModel.content = '一\n二\n三\n四'
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.revisionDiff.at(-1)).toEqual({ type: 'add', text: '四' })
  })

  // 快速点两个版本: 慢回来的旧响应不能把选择改回上一个, 否则回滚错版本
  it('快速切换历史版本时只认最后一次选择', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '草稿', content: '当前正文', category: null, tags: [], status: 3 },
    })
    api.getArticleRevisions.mockResolvedValue({
      code: 0,
      data: [
        { id: 7, article_id: 4, title: '旧版 7', created_at: '2026-12-01T10:00:00.000Z' },
        { id: 8, article_id: 4, title: '旧版 8', created_at: '2026-12-02T10:00:00.000Z' },
      ],
    })
    const resolvers = []
    api.getArticleRevision.mockImplementation(id => new Promise((resolve) => {
      resolvers.push({ id, resolve })
    }))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('草稿'))

    const opening = wrapper.vm.openRevisions()
    await vi.waitFor(() => expect(wrapper.vm.revisions).toHaveLength(2))
    // openRevisions 自动选了第一条 (id 7), 请求还挂着; 此时用户点 id 8
    const selecting = wrapper.vm.selectRevision(wrapper.vm.revisions[1])
    await vi.waitFor(() => expect(resolvers).toHaveLength(2))

    // 旧请求 (id 7) 后回来, 不能覆盖 id 8 的选择
    resolvers[0].resolve({ code: 0, data: { id: 7, content: '正文 7' } })
    await flushPromises()
    expect(wrapper.vm.selectedRevision).toBeNull()

    resolvers[1].resolve({ code: 0, data: { id: 8, content: '正文 8' } })
    await Promise.all([opening, selecting])
    expect(wrapper.vm.selectedRevision.content).toBe('正文 8')
  })

  // 版本内容加载失败: 清掉旧选择, 不能还留着「回滚到此版本」;
  // 失败提示由请求拦截器统一弹, 视图不再叠加第二条
  it('版本内容加载失败时清空选择且不重复提示', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '草稿', content: '当前正文', category: null, tags: [], status: 3 },
    })
    api.getArticleRevisions.mockResolvedValue({
      code: 0,
      data: [{ id: 7, article_id: 4, title: '旧版', created_at: '2026-12-01T10:00:00.000Z' }],
    })
    api.getArticleRevision.mockRejectedValueOnce(new Error('boom'))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('草稿'))
    await wrapper.vm.openRevisions()

    expect(wrapper.vm.selectedRevision).toBeNull()
    expect(window.$message.error).not.toHaveBeenCalled()
  })

  // 列表加载失败原来显示成「还没有历史版本」, 也没有重试入口
  it('历史版本列表加载失败可以重试', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '草稿', content: '当前正文', category: null, tags: [], status: 3 },
    })
    api.getArticleRevisions.mockRejectedValueOnce(new Error('boom'))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('草稿'))
    await wrapper.vm.openRevisions()

    expect(wrapper.vm.revisionError).toBe(true)
    // 抽屉 Teleport 到 body, 不在 wrapper.text() 里
    expect(document.body.textContent).toContain('历史版本加载失败')
    expect(document.body.textContent).not.toContain('还没有历史版本')

    api.getArticleRevisions.mockResolvedValueOnce({ code: 0, data: [] })
    const retry = [...document.querySelectorAll('button')].find(b => b.textContent.includes('重新加载'))
    retry.click()
    await vi.waitFor(() => expect(wrapper.vm.revisionError).toBe(false))
    expect(document.body.textContent).toContain('还没有历史版本')
  })

  // 回滚直接覆盖表单, 未保存的修改不会进历史; 有改动要先确认
  it('有未保存修改时回滚先确认, 取消则不回滚', async () => {
    routeState.params = { id: '4' }
    api.getArticleById.mockResolvedValue({
      code: 0,
      data: { id: 4, title: '草稿', content: '当前正文', category: null, tags: [], status: 3 },
    })
    api.getArticleRevisions.mockResolvedValue({
      code: 0,
      data: [{ id: 7, article_id: 4, title: '旧版', created_at: '2026-12-01T10:00:00.000Z' }],
    })
    api.getArticleRevision.mockResolvedValue({ code: 0, data: { id: 7, content: '旧正文' } })
    api.restoreArticleRevision.mockClear()

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.formModel.title).toBe('草稿'))
    await wrapper.vm.openRevisions()

    wrapper.vm.formModel.content = '改了还没保存'
    await wrapper.vm.$nextTick()
    wrapper.vm.handleRestore()

    expect(window.$dialog.warning).toHaveBeenCalled()
    expect(api.restoreArticleRevision).not.toHaveBeenCalled()
  })

  it('新建文章时不请求历史版本', async () => {
    api.getArticleRevisions.mockClear()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    await wrapper.vm.openRevisions()
    expect(api.getArticleRevisions).not.toHaveBeenCalled()
  })

  // 编辑器里的图片走本站上传, 以前没有 onUploadImg, 选图后没反应
  it('编辑器上传图片走 /api/upload, 回调相对地址', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ code: 0, data: 'public/uploaded/a.png' }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountPage()
    const callback = vi.fn()

    await wrapper.vm.handleUploadImg([new File(['x'], 'a.png', { type: 'image/png' })], callback)

    expect(fetchMock).toHaveBeenCalledWith('/api/upload', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
    }))
    expect(callback).toHaveBeenCalledWith(['/public/uploaded/a.png'])
  })

  it('上传失败时提示并回调空数组', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: async () => ({ code: 9004, message: '数据库操作异常' }),
    }))
    const wrapper = mountPage()
    const callback = vi.fn()

    await wrapper.vm.handleUploadImg([new File(['x'], 'a.png')], callback)

    expect(callback).toHaveBeenCalledWith([])
    expect(window.$message.error).toHaveBeenCalledWith('数据库操作异常')
  })

  it('编辑器跟随后台明暗, 发布按钮用主色而不是危险色', async () => {
    const { useThemeStore } = await import('@/store')
    useThemeStore().setMode('dark')
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.findComponent({ name: 'MdEditor' }).props('theme')).toBe('dark')
    const publish = wrapper.findAllComponents({ name: 'Button' }).find(b => b.text().includes('发布文章'))
    expect(publish.props('type')).toBe('primary')
  })

  it('有未保存的修改时离开要确认, 保存后不再拦', async () => {
    const confirm = vi.fn()
    window.$dialog = { confirm }
    api.saveOrUpdateArticle.mockResolvedValue({ code: 0, data: { id: 21 } })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    // 刚打开没有改动: 直接放行, 关浏览器标签也不拦
    expect(wrapper.vm.isDirty).toBe(false)
    expect(wrapper.vm.confirmLeave()).toBe(true)
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)

    wrapper.vm.formModel.content = '写了一半'
    expect(wrapper.vm.isDirty).toBe(true)

    // 浏览器关闭 / 刷新: 触发浏览器自带的确认
    const dirty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)

    // 站内跳转: 弹确认框, 取消就留下
    const leaving = wrapper.vm.confirmLeave()
    expect(confirm).toHaveBeenCalledTimes(1)
    confirm.mock.calls[0][0].cancel()
    await expect(leaving).resolves.toBe(false)

    // 存成草稿后不再拦
    await wrapper.vm.handleDraft()
    expect(wrapper.vm.isDirty).toBe(false)
    expect(wrapper.vm.confirmLeave()).toBe(true)
  })

  // 标签选项加载失败时发布弹窗要能重试, 否则只能手打名字造重复标签
  it('标签选项加载失败时可重试', async () => {
    api.getTagOption.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.tagError).toBe(true))

    api.getTagOption.mockResolvedValueOnce({ code: 0, data: [{ label: 'Go' }] })
    await wrapper.vm.loadTagOptions()

    expect(wrapper.vm.tagError).toBe(false)
    expect(wrapper.vm.tagOptions).toEqual([{ value: 'Go', label: 'Go' }])
  })

  // 回归: 保存请求在途时编辑器仍可输入, 以前成功后读实时表单,
  // 会把没发出去的新正文记成已保存, 之后离开不再提醒, 内容直接丢
  it('保存期间的输入仍算未保存', async () => {
    let resolveSave
    api.saveOrUpdateArticle.mockImplementationOnce(() => new Promise((r) => {
      resolveSave = r
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())
    wrapper.vm.formModel.title = '标题'
    wrapper.vm.formModel.content = '发布时的正文'
    wrapper.vm.handlePublish()
    wrapper.vm.formRef = { validate: cb => cb(null) }

    const saving = wrapper.vm.handleSave()
    await vi.waitFor(() => expect(api.saveOrUpdateArticle).toHaveBeenCalled())

    wrapper.vm.formModel.content = '请求回来前又写的一段'
    resolveSave({ code: 0, data: { id: 21 } })
    await saving
    await vi.waitFor(() => expect(wrapper.vm.btnLoading).toBe(false))

    expect(wrapper.vm.isDirty).toBe(true)
  })

  // 编辑器标题栏实时显示字数与阅读时长, 空正文时不占位置
  it('实时显示正文字数与阅读时长', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())
    expect(wrapper.vm.wordCount).toBe(0)
    expect(wrapper.find('[data-write-stats]').exists()).toBe(false)

    wrapper.vm.formModel.content = '中 文 测 试'
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.wordCount).toBe(4)
    expect(wrapper.vm.readingMinutes).toBe(1)
    expect(wrapper.find('[data-write-stats]').text()).toContain('4 字')
  })

  // Cmd / Ctrl + S 保存草稿: 弹窗打开时不抢快捷键
  it('cmd / Ctrl + S 保存草稿', async () => {
    api.saveOrUpdateArticle.mockClear()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }))
    await flushPromises()
    expect(api.saveOrUpdateArticle).toHaveBeenCalledTimes(1)
    expect(api.saveOrUpdateArticle.mock.calls[0][0]).toMatchObject({ status: 3 })

    // 发布弹窗打开时不动表单
    wrapper.vm.modalVisible = true
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true }))
    await flushPromises()
    expect(api.saveOrUpdateArticle).toHaveBeenCalledTimes(1)

    // 其它按键不触发
    wrapper.vm.modalVisible = false
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))
    await flushPromises()
    expect(api.saveOrUpdateArticle).toHaveBeenCalledTimes(1)
  })

  // 搜索 / 分享预览: 标题与摘要按常见长度截断, 没填摘要时从正文里去掉 Markdown
  it('搜索与分享预览按标题 / 摘要 / 正文生成', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '  一篇标题  '
    wrapper.vm.formModel.desc = '  一段摘要  '
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.seoTitle).toBe('一篇标题')
    expect(wrapper.vm.seoDescription).toBe('一段摘要')

    wrapper.vm.formModel.desc = ''
    wrapper.vm.formModel.content = '# 小标题\n\n```go\ncode\n```\n正文内容，[链接](https://example.com)，**加粗**文字'
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.seoDescription).toContain('正文内容')
    expect(wrapper.vm.seoDescription).not.toContain('```')
    expect(wrapper.vm.seoDescription).not.toContain('example.com')

    wrapper.vm.formModel.title = '标'.repeat(80)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.seoTitle).toHaveLength(60)

    // 打开预览时读一次站点配置, 只读一次
    await wrapper.vm.openPreview()
    expect(wrapper.vm.previewVisible).toBe(true)
    expect(wrapper.vm.siteName).toBe('示例博客')
    await wrapper.vm.openPreview()
    expect(api.getConfig).toHaveBeenCalledTimes(1)
  })

  // 发布前检查: 标题过长、缺描述、缺封面、正文过短都会列出, 补齐后不再提示
  it('发布前检查列出可能影响展示的问题', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    wrapper.vm.formModel.title = '标'.repeat(70)
    wrapper.vm.formModel.content = '短正文'
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.publishChecks.map(check => check.key)).toEqual(['title', 'desc', 'img', 'short'])
    expect(wrapper.vm.publishChecks[0].text).toContain('70')

    wrapper.vm.formModel.title = '正常标题'
    wrapper.vm.formModel.desc = '一段描述'
    wrapper.vm.formModel.img = '/upload/a.webp'
    wrapper.vm.formModel.content = '字'.repeat(100)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.publishChecks).toEqual([])
  })

  // 配置接口挂了也不能挡住预览, 退回占位站名
  it('站点配置加载失败时预览照常打开', async () => {
    api.getConfig.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getCategoryOption).toHaveBeenCalled())

    await wrapper.vm.openPreview()
    expect(wrapper.vm.previewVisible).toBe(true)
    expect(wrapper.vm.siteName).toBe('我的博客')
  })
})
