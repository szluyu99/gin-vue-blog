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

  // 回归: 封面以前是 CSS 背景, 浏览器按背景图的最低优先级下载, 详情页实测
  // LCP 八成时间都在等它; 现在必须是能标高优先级的 <img>
  it('封面用 img 按首屏高优先级加载, 兜底渐变仍交给 banner-scene', async () => {
    const wrapper = mountBanner()
    await wrapper.vm.$nextTick()

    const banner = wrapper.find('.banner-scene')
    expect(banner.exists()).toBe(true)
    expect(banner.attributes('style')).toContain('linear-gradient')

    const cover = banner.find('img.banner-cover-img')
    expect(cover.exists()).toBe(true)
    expect(cover.attributes('src')).toContain('home.png')
    expect(cover.attributes('fetchpriority')).toBe('high')
    expect(cover.attributes('loading')).toBe('eager')
  })

  it('没有配置封面时不渲染封面图, 只保留渐变兜底', async () => {
    const wrapper = mountBanner('')
    await wrapper.vm.$nextTick()

    expect(wrapper.find('img.banner-cover-img').exists()).toBe(false)
    expect(wrapper.vm.coverStyle['--banner-fallback']).toContain('linear-gradient')
  })
})
