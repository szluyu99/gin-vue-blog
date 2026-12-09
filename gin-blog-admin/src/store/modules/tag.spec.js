import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTagStore } from '@/store'

// tag store 里的关闭标签逻辑会跳转路由, 这里只断言跳到了哪
vi.mock('@/router', () => ({
  router: { push: vi.fn(), replace: vi.fn(), currentRoute: { query: {} } },
  resetRouter: vi.fn(),
}))
vi.mock('@/api', () => ({ default: {} }))

function tag(path) {
  return { name: path.slice(1), path, title: path.slice(1) }
}

describe('tag store', () => {
  let store

  beforeEach(async () => {
    setActivePinia(createPinia())
    store = useTagStore()
    const { router } = await import('@/router')
    router.push.mockClear()
    window.$loadingBar = { start: vi.fn(), finish: vi.fn(), error: vi.fn() }
  })

  it('addTag 追加新标签并激活', async () => {
    store.addTag(tag('/home'))
    store.addTag(tag('/article'))
    await vi.waitFor(() => expect(store.activeTag).toBe('/article'))

    expect(store.tags.map(e => e.path)).toEqual(['/home', '/article'])
    expect(store.activeIndex).toBe(1)
  })

  it('addTag 重复 path 时替换而不是追加', () => {
    store.addTag(tag('/home'))
    store.addTag({ ...tag('/home'), title: '新标题' })

    expect(store.tags).toHaveLength(1)
    expect(store.tags[0].title).toBe('新标题')
  })

  // 仪表盘的待审核入口是 /message/comment?tab=not_review, 侧边栏标签是
  // /message/comment: 同一页面不能各占一个标签, 但要点回对应的筛选地址
  it('addTag 同一页面带不同 query 时复用标签并更新地址', async () => {
    store.addTag(tag('/message/comment'))
    store.addTag({ ...tag('/message/comment?tab=not_review'), title: '评论管理' })
    await vi.waitFor(() => expect(store.activeTag).toBe('/message/comment?tab=not_review'))

    expect(store.tags).toHaveLength(1)
    expect(store.tags[0].path).toBe('/message/comment?tab=not_review')
  })

  it('removeTag 关闭非当前标签时不跳转', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article')])
    store.activeTag = '/article'

    await store.removeTag('/home')

    expect(store.tags.map(e => e.path)).toEqual(['/article'])
    expect(router.push).not.toHaveBeenCalled()
  })

  it('removeTag 关闭当前标签时跳到左边的标签', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article'), tag('/user')])
    store.activeTag = '/article'

    await store.removeTag('/article')

    expect(router.push).toHaveBeenCalledWith('/home')
    expect(store.tags.map(e => e.path)).toEqual(['/home', '/user'])
  })

  it('removeTag 关闭第一个标签时跳到第二个标签', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article')])
    store.activeTag = '/home'

    await store.removeTag('/home')

    expect(router.push).toHaveBeenCalledWith('/article')
  })

  // 标签栏只剩一个时保存文章, 原来的 tags[1].path 会抛 TypeError
  it('removeTag 只剩一个标签时回首页, 不抛错', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/article/write')])
    store.activeTag = '/article/write'

    await store.removeTag('/article/write')
    expect(router.push).toHaveBeenCalledWith('/')
    expect(store.tags).toEqual([])
  })

  it('removeTag 关闭不存在的标签时不跳转', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home')])
    store.activeTag = '/home'

    await store.removeTag('/nope')

    expect(router.push).not.toHaveBeenCalled()
    expect(store.tags).toHaveLength(1)
  })

  it('removeOther 只保留指定标签, 关掉当前标签时会跳转', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article'), tag('/user')])
    store.activeTag = '/user'

    await store.removeOther('/home')

    expect(store.tags.map(e => e.path)).toEqual(['/home'])
    expect(router.push).toHaveBeenCalledWith('/home')
  })

  it('removeOther 默认关闭当前标签之外的所有标签', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article')])
    store.activeTag = '/article'

    await store.removeOther()

    expect(store.tags.map(e => e.path)).toEqual(['/article'])
    expect(router.push).not.toHaveBeenCalled()
  })

  it('removeLeft 关掉左侧标签, 当前标签被关掉则跳到最后一个', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article'), tag('/user')])
    store.activeTag = '/home'

    await store.removeLeft('/article')

    expect(store.tags.map(e => e.path)).toEqual(['/article', '/user'])
    expect(router.push).toHaveBeenCalledWith('/user')
  })

  it('removeRight 关掉右侧标签, 当前标签保留时不跳转', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article'), tag('/user')])
    store.activeTag = '/home'

    await store.removeRight('/article')

    expect(store.tags.map(e => e.path)).toEqual(['/home', '/article'])
    expect(router.push).not.toHaveBeenCalled()
  })

  // 编辑页有未保存修改时, 确认框点「取消」会让 push 返回 NavigationFailure:
  // 标签栏必须保持原样, 否则页面还在编辑器、标签却没了, 之后保存也找不到标签
  it('跳转被取消时 removeTag 保持标签不变', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article')])
    store.activeTag = '/article'
    router.push.mockResolvedValueOnce({ type: 4 })

    await store.removeTag('/article')

    expect(store.tags.map(e => e.path)).toEqual(['/home', '/article'])
    expect(store.activeTag).toBe('/article')
  })

  it('跳转被取消时 removeOther 保持标签不变', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article'), tag('/user')])
    store.activeTag = '/user'
    router.push.mockResolvedValueOnce({ type: 4 })

    await store.removeOther('/home')

    expect(store.tags.map(e => e.path)).toEqual(['/home', '/article', '/user'])
  })

  it('跳转被取消时 removeLeft 保持标签不变', async () => {
    const { router } = await import('@/router')
    store.setTags([tag('/home'), tag('/article'), tag('/user')])
    store.activeTag = '/home'
    router.push.mockResolvedValueOnce({ type: 4 })

    await store.removeLeft('/article')

    expect(store.tags.map(e => e.path)).toEqual(['/home', '/article', '/user'])
  })

  it('resetTags 清空标签', () => {
    store.setTags([tag('/home')])
    store.activeTag = '/home'

    store.resetTags()

    expect(store.tags).toEqual([])
    expect(store.activeTag).toBe('')
  })

  it('updateAliveKey 按 route name 刷新 keepAlive 的 key', () => {
    store.updateAliveKey('Article')
    const first = store.aliveKeys.Article
    expect(first).toBeTypeOf('number')

    store.updateAliveKey('Article')
    expect(store.aliveKeys.Article).toBeGreaterThanOrEqual(first)
  })

  it('reloadTag 通过 reloading 触发一次白屏, 结束后恢复', async () => {
    // layout/index.vue 里是 v-if="tagStore.reloading"
    expect(store.reloading).toBe(true)

    const done = store.reloadTag()
    expect(store.reloading).toBe(false)

    await done

    expect(store.reloading).toBe(true)
    expect(window.$loadingBar.start).toHaveBeenCalled()
  })
})
