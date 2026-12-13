import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { useNotificationStore } from '@/store'

import MobileBottomNav from './MobileBottomNav.vue'

const routeState = reactive({ name: 'Home' })
// 能力开关: 默认是有后端的动态站, 单条用例切成静态站
const caps = vi.hoisted(() => ({ auth: true, comment: true, reaction: true }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))
function asStatic(fn) {
  Object.assign(caps, { auth: false, comment: false, reaction: false })
  return Promise.resolve().then(fn).finally(() => Object.assign(caps, { auth: true, comment: true, reaction: true }))
}

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
}))

const RouterLinkStub = {
  props: ['to'],
  template: '<a :data-to="typeof to === \'string\' ? to : to.path"><slot /></a>',
}

function mountNav() {
  return mount(MobileBottomNav, {
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

function links(wrapper) {
  return wrapper.findAll('a')
}

describe('手机底部导航', () => {
  // 静态站没有个人中心, 底栏最后一格换成只存在本地的稍后读
  it('没有账号能力时「我的」换成稍后读', () => asStatic(() => {
    const wrapper = mountNav()
    const targets = links(wrapper).map(a => a.attributes('data-to'))
    expect(targets).not.toContain('/user')
    expect(targets).toContain('/later')
  }))

  beforeEach(() => {
    setActivePinia(createPinia())
    routeState.name = 'Home'
  })

  // 手机上顶部导航没有铃铛: 未读通知数要挂在「我的」入口上
  it('把未读通知数显示在「我的」入口上', () => {
    const store = useNotificationStore()
    store.unreadCount = 5
    const wrapper = mountNav()

    const my = links(wrapper).find(a => a.attributes('data-to') === '/user')
    expect(my.text()).toContain('5')
    expect(my.attributes('aria-label')).toBe('我的，5 条未读通知')
  })

  it('未读超过 99 显示 99+', () => {
    const store = useNotificationStore()
    store.unreadCount = 120
    const wrapper = mountNav()

    const my = links(wrapper).find(a => a.attributes('data-to') === '/user')
    expect(my.text()).toContain('99+')
  })

  it('没有未读时不显示角标', () => {
    const wrapper = mountNav()

    const my = links(wrapper).find(a => a.attributes('data-to') === '/user')
    expect(my.text()).toBe('我的')
    expect(my.attributes('aria-label')).toBeUndefined()
  })

  it('手机底栏给出首页 / 归档 / 说说 / 相册 / 我的五个入口', () => {
    const wrapper = mountNav()

    expect(wrapper.find('nav').attributes('aria-label')).toBe('底部导航')
    expect(links(wrapper).map(a => a.attributes('data-to'))).toEqual([
      '/',
      '/archives',
      '/talks',
      '/albums',
      '/user',
    ])
    expect(wrapper.text()).toContain('首页')
    expect(wrapper.text()).toContain('我的')
  })

  it('详情页也点亮对应的一级入口', () => {
    routeState.name = 'TalkDetail'
    const wrapper = mountNav()

    const active = links(wrapper).filter(a => a.attributes('aria-current') === 'page')
    expect(active).toHaveLength(1)
    expect(active[0].attributes('data-to')).toBe('/talks')
  })

  // 「我赞过的」是个人中心的子页, 底栏同样要点亮「我的」
  it('个人中心的子页点亮「我的」', () => {
    for (const name of ['MyLikes', 'MyComments', 'Notification']) {
      routeState.name = name
      const wrapper = mountNav()
      const active = links(wrapper).filter(a => a.attributes('aria-current') === 'page')
      expect(active).toHaveLength(1)
      expect(active[0].attributes('data-to')).toBe('/user')
    }
  })

  it('文章详情的底栏点亮首页', () => {
    routeState.name = 'Article'
    const wrapper = mountNav()

    const active = links(wrapper).filter(a => a.attributes('aria-current') === 'page')
    expect(active).toHaveLength(1)
    expect(active[0].attributes('data-to')).toBe('/')
  })

  // 选中项图标多一层主色胶囊底并轻微上浮, 扫一眼就知道当前在哪
  it('选中项的图标有胶囊底, 其它项没有', () => {
    const wrapper = mountNav()
    const active = links(wrapper).find(a => a.attributes('aria-current') === 'page')
    const inactive = links(wrapper).find(a => a.attributes('aria-current') !== 'page')

    expect(active.find('.nav-icon').classes()).toContain('bg-primary/12')
    expect(active.find('.nav-icon').attributes('data-active')).toBe('true')
    expect(active.find('.nav-icon .text-xl').classes()).toContain('scale-110')
    expect(inactive.find('.nav-icon').classes()).not.toContain('bg-primary/12')
    expect(inactive.find('.nav-icon').attributes('data-active')).toBeUndefined()
  })
})
