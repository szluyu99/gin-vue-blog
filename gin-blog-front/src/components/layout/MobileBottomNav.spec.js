import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import MobileBottomNav from './MobileBottomNav.vue'

const routeState = reactive({ name: 'Home' })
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
  beforeEach(() => {
    routeState.name = 'Home'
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
})
