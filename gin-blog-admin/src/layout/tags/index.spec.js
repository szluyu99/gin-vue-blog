import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'

import { useTagStore } from '@/store'
import AppTags from './index.vue'

// vi.mock 的工厂会被提升到文件顶部, 普通 const 在那时还没初始化
const { push, handleScroll, routeRef } = vi.hoisted(() => ({
  push: vi.fn(),
  handleScroll: vi.fn(),
  routeRef: { current: null },
}))
vi.mock('@/router', async importOriginal => ({
  ...await importOriginal(),
  router: { push },
}))
vi.mock('vue-router', async (importOriginal) => {
  // 用真正的响应式 route: 标签栏监听 fullPath, 测试要能模拟页内 query 变化
  const { reactive } = await import('vue')
  routeRef.current = reactive({ path: '/b', fullPath: '/b', name: 'B', meta: { title: 'B' } })
  return {
    ...await importOriginal(),
    useRoute: () => routeRef.current,
    useRouter: () => ({ push }),
  }
})

// 替换 ScrollX, 只关心它被要求滚动到什么位置
const ScrollXStub = {
  name: 'ScrollX',
  setup(_props, { slots, expose }) {
    expose({ handleScroll })
    return () => h('div', slots.default?.())
  },
}

const tags = [
  { name: 'A', path: '/a', title: 'A' },
  { name: 'B', path: '/b', title: 'B' },
  { name: 'C', path: '/c', title: 'C' },
]

// jsdom 里所有元素的 offsetLeft / offsetWidth 都是 0, 手动给每个标签造不同的几何值,
// 这样才能从 handleScroll 的入参反推出用的是哪一个标签
function stubGeometry(wrapper) {
  wrapper.findAll('.n-tag').forEach((tag, i) => {
    Object.defineProperty(tag.element, 'offsetLeft', { value: (i + 1) * 100 })
    Object.defineProperty(tag.element, 'offsetWidth', { value: (i + 1) * 10 })
  })
}

async function mountTags() {
  const wrapper = mount(AppTags, {
    global: { stubs: { ScrollX: ScrollXStub, ContextMenu: true } },
  })
  await wrapper.vm.$nextTick()
  stubGeometry(wrapper)
  return wrapper
}

describe('标签栏', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    push.mockClear()
    handleScroll.mockClear()
    routeRef.current.path = '/b'
    routeRef.current.fullPath = '/b'
    window.$loadingBar = { start: vi.fn(), finish: vi.fn(), error: vi.fn() }
  })

  // 页内切换筛选只改 query 不改 path: 标签也要跟着更新地址, 否则从标签栏
  // 点回来会按旧地址复原成旧筛选
  it('页内 query 变化后标签地址跟着更新', async () => {
    const tagStore = useTagStore()
    tagStore.setTags([{ name: 'B', path: '/b', title: 'B' }])
    const wrapper = await mountTags()
    expect(tagStore.tags).toHaveLength(1)

    routeRef.current.fullPath = '/b?tab=not_review'
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()

    expect(tagStore.tags).toHaveLength(1)
    expect(tagStore.tags[0].path).toBe('/b?tab=not_review')
    expect(tagStore.activeTag).toBe('/b?tab=not_review')
  })

  it('滚动定位取的是激活标签自己的元素', async () => {
    // A21: 原来是 tabRefs.value[activeIndex], 而 v-for 上的模板 ref 数组
    // Vue 不保证顺序与 tags 一致, 顺序一旦错位就会滚到别的标签上。
    // 现在按 path 存元素, 与渲染顺序无关
    const tagStore = useTagStore()
    tagStore.setTags(tags)
    const wrapper = await mountTags()

    handleScroll.mockClear()
    await tagStore.setActiveTag('/c')
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    // 第三个标签: offsetLeft 300, offsetWidth 30
    expect(handleScroll).toHaveBeenLastCalledWith(330, 30)

    await tagStore.setActiveTag('/a')
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(handleScroll).toHaveBeenLastCalledWith(110, 10)
  })

  it('标签被移除后不再持有它的元素', async () => {
    const tagStore = useTagStore()
    tagStore.setTags(tags)
    const wrapper = await mountTags()

    await tagStore.removeTag('/c')
    await wrapper.vm.$nextTick()
    handleScroll.mockClear()

    // 激活一个已经不存在的标签: 找不到元素就不滚动, 也不能抛异常
    await tagStore.setActiveTag('/c')
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(handleScroll).not.toHaveBeenCalled()
  })

  // 标签原来是 span + @click, 不可聚焦; 现在要能 Tab 到、回车切页
  it('标签可以键盘聚焦并回车切换', async () => {
    const tagStore = useTagStore()
    tagStore.setTags(tags)
    const wrapper = await mountTags()

    const first = wrapper.findAll('.n-tag')[0]
    expect(first.attributes('tabindex')).toBe('0')
    expect(first.attributes('role')).toBe('link')

    await first.trigger('keydown', { key: 'Enter' })
    expect(push).toHaveBeenCalledWith('/a')

    push.mockClear()
    await first.trigger('keydown', { key: ' ' })
    expect(push).toHaveBeenCalledWith('/a')
  })

  it('关闭当前标签会跳到左边那个', async () => {
    const tagStore = useTagStore()
    tagStore.setTags(tags)
    await tagStore.setActiveTag('/b')

    await tagStore.removeTag('/b')

    expect(push).toHaveBeenCalledWith('/a')
    expect(tagStore.tags.map(t => t.path)).toEqual(['/a', '/c'])
  })

  it('关闭第一个标签会跳到第二个', async () => {
    const tagStore = useTagStore()
    tagStore.setTags(tags)
    await tagStore.setActiveTag('/a')

    await tagStore.removeTag('/a')

    expect(push).toHaveBeenCalledWith('/b')
  })

  it('切换标签被取消时保持原来的激活标签', async () => {
    const tagStore = useTagStore()
    tagStore.setTags(tags)
    const wrapper = await mountTags()
    await tagStore.setActiveTag('/b')
    // 编辑页未保存修改时确认框点取消, 导航返回 NavigationFailure
    push.mockResolvedValueOnce({ type: 4 })

    await wrapper.findAll('.n-tag')[0].trigger('click')
    await wrapper.vm.$nextTick()

    expect(push).toHaveBeenCalledWith('/a')
    expect(tagStore.activeTag).toBe('/b')
  })

  // 回归: 两篇「修改文章」页签路由名相同, 以前点非激活页签的刷新图标
  // 会刷新当前正在看的页面, 目标页反而没动
  it('刷新图标只作用于当前激活的标签', async () => {
    const tagStore = useTagStore()
    tagStore.setTags([
      { name: 'Edit', path: '/article/write/5', title: '修改文章' },
      { name: 'Edit', path: '/article/write/6', title: '修改文章' },
    ])
    const wrapper = await mountTags()
    // 挂载时的路由 watcher 会把当前页 /b 加进标签并激活, 这里再切回文章 6
    await tagStore.setActiveTag('/article/write/6')
    const updateSpy = vi.spyOn(tagStore, 'updateAliveKey')
    const reloadSpy = vi.spyOn(tagStore, 'reloadTag').mockResolvedValue(undefined)

    const editTags = wrapper.findAll('.n-tag').filter(tag => tag.text().includes('修改文章'))
    const [first, second] = editTags
    await first.find('.i-mdi\\:refresh').trigger('click')
    expect(updateSpy).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()

    await second.find('.i-mdi\\:refresh').trigger('click')
    expect(updateSpy).toHaveBeenCalledWith('Edit')
    expect(reloadSpy).toHaveBeenCalledTimes(1)
  })
})
