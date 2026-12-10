import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAppStore } from '@/store'
import HomeBanner from './HomeBanner.vue'

// 一言走网络接口; 封面断言不依赖它, 固定返回即可
vi.mock('@/utils', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, getOneSentence: () => Promise.resolve('测试一言') }
})

function mountBanner(cover = 'public/uploaded/home.png') {
  const wrapper = mount(HomeBanner, {
    global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
  })
  // pageList / blogConfig 是 getter, 要改背后的 state
  const store = useAppStore()
  store.page_list = [{ label: 'home', cover }]
  store.blog_config = { website_name: '测试博客' }
  return wrapper
}

describe('首页封面', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // 请求还没回来就切走页面: 不能在卸载后启动定时器继续写已销毁的组件
  it('一言未返回时卸载, 不再启动打字定时器', async () => {
    const spy = vi.spyOn(globalThis, 'setInterval')
    const wrapper = mountBanner()
    wrapper.unmount()
    await flushPromises()

    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  // 关闭页面动效 / 系统减少动效时不要再逐字打, 直接显示完整一言
  it('关闭页面动效时一言一次显示完', async () => {
    const wrapper = mountBanner()
    useAppStore().effects = false
    await flushPromises()

    expect(wrapper.text()).toContain('测试一言')
  })

  it('系统减少动效时一言一次显示完', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })))
    const wrapper = mountBanner()
    await flushPromises()

    expect(wrapper.text()).toContain('测试一言')
  })

  // 封面和渐变兜底是挂在 CSS 变量上的, 由 .banner-scene::after 渲染;
  // 模板里漏掉变量或类名, 视差和兜底底色都会失效, 但没有其它用例会变红
  it('封面与兜底渐变交给 banner-scene 的伪元素', async () => {
    const wrapper = mountBanner()
    await wrapper.vm.$nextTick()

    const banner = wrapper.find('.banner-scene')
    expect(banner.exists()).toBe(true)
    expect(banner.attributes('style')).toContain('--banner-cover')
    expect(banner.attributes('style')).toContain('home.png')
    expect(banner.attributes('style')).toContain('linear-gradient')
  })

  it('没有配置封面时只保留渐变兜底', async () => {
    const wrapper = mountBanner('')
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.coverStyle['--banner-cover']).toBe('none')
    expect(wrapper.vm.coverStyle['--banner-fallback']).toContain('linear-gradient')
  })
})
