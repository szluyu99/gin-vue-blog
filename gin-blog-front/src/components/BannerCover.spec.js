import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import BannerCover from './BannerCover.vue'

function stubMatchMedia(matches) {
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })))
}

describe('页面头图', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // 回归: 头图以前是 CSS 背景, 浏览器按最低优先级下载; 现在是首屏 <img>,
  // 必须带高优先级, 否则改回背景图 / 漏掉属性 LCP 会悄悄变慢
  it('首屏头图用 img 高优先级加载', () => {
    const wrapper = mount(BannerCover, { props: { src: 'public/uploaded/cover.png' } })
    const img = wrapper.find('img.banner-cover-img')

    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('/public/uploaded/cover.png')
    expect(img.attributes('fetchpriority')).toBe('high')
    expect(img.attributes('loading')).toBe('eager')
    expect(img.attributes('decoding')).toBe('async')
    // 头图是纯装饰, 读屏不需要重复念一遍
    expect(img.attributes('alt')).toBe('')
  })

  // 窄屏不该下整张原图: 本地上传的图片走缩略图接口
  it('窄屏时本地上传的封面走缩略图', () => {
    stubMatchMedia(true)
    const wrapper = mount(BannerCover, { props: { src: 'public/uploaded/cover.png' } })

    expect(wrapper.find('img').attributes('src')).toBe('/api/thumb?name=cover.png&w=1280')
  })

  // 外链图床自己有 CDN / 图片处理, 不能换成本站缩略图
  it('外链封面原样使用', () => {
    stubMatchMedia(true)
    const wrapper = mount(BannerCover, { props: { src: 'https://cdn.example.com/a.png' } })

    expect(wrapper.find('img').attributes('src')).toBe('https://cdn.example.com/a.png')
  })

  it('没有封面时不渲染 img', () => {
    const wrapper = mount(BannerCover, { props: { src: '' } })

    expect(wrapper.find('img').exists()).toBe(false)
  })
})
