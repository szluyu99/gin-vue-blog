import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import ReadingProgress from './ReadingProgress.vue'

const routeState = vi.hoisted(() => ({ name: 'Article' }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
}))

function stubScroll({ scrollY, innerHeight = 1000, scrollHeight }) {
  Object.defineProperty(window, 'innerHeight', { value: innerHeight, configurable: true })
  Object.defineProperty(window, 'scrollY', { value: scrollY, configurable: true })
  Object.defineProperty(window, 'pageYOffset', { value: scrollY, configurable: true })
  Object.defineProperty(document.documentElement, 'scrollTop', { value: scrollY, configurable: true })
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: scrollHeight, configurable: true })
}

describe('阅读进度线', () => {
  it('只在文章页渲染, 纯装饰', () => {
    routeState.name = 'Home'
    expect(mount(ReadingProgress).find('.reading-progress').exists()).toBe(false)

    routeState.name = 'Article'
    const wrapper = mount(ReadingProgress)
    const bar = wrapper.find('.reading-progress')
    expect(bar.exists()).toBe(true)
    expect(bar.attributes('aria-hidden')).toBe('true')
    expect(bar.find('.reading-progress-bar').exists()).toBe(true)
  })

  it('按滚动位置更新进度, 到顶和到底夹在 0~1 之间', async () => {
    routeState.name = 'Article'
    stubScroll({ scrollY: 500, scrollHeight: 2000 })
    const wrapper = mount(ReadingProgress, { attachTo: document.body })

    const scaleOf = () => wrapper.find('.reading-progress-bar').attributes('style')
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => {
      expect(Number(scaleOf().match(/scaleX\(([0-9.]+)\)/)?.[1])).toBeGreaterThan(0.45)
    })
    expect(Number(scaleOf().match(/scaleX\(([0-9.]+)\)/)?.[1])).toBeLessThan(0.55)

    // 滚过页面底部时进度不会超过 1
    stubScroll({ scrollY: 5000, scrollHeight: 2000 })
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => {
      expect(scaleOf()).toContain('scaleX(1)')
    })

    wrapper.unmount()
  })

  it('没有可滚动高度时进度为 0', async () => {
    routeState.name = 'Article'
    stubScroll({ scrollY: 0, scrollHeight: 600 })
    const wrapper = mount(ReadingProgress, { attachTo: document.body })
    window.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => {
      expect(wrapper.find('.reading-progress-bar').attributes('style')).toContain('scaleX(0)')
    })
    wrapper.unmount()
  })
})
