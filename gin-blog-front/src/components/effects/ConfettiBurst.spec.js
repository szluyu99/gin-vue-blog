import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAppStore } from '@/store'
import { petEmit } from '@/utils/pet'
import ConfettiBurst from './ConfettiBurst.vue'

describe('读完彩带', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('读到文末时撒一把彩带', async () => {
    const wrapper = mount(ConfettiBurst)
    expect(wrapper.find('.confetti-layer').exists()).toBe(false)

    petEmit('finish')
    await wrapper.vm.$nextTick()

    const layer = wrapper.find('.confetti-layer')
    expect(layer.exists()).toBe(true)
    // 纯装饰: 读屏和点击都不该碰到它
    expect(layer.attributes('aria-hidden')).toBe('true')
    expect(wrapper.findAll('.confetti-piece')).toHaveLength(28)
    // 每片的方向 / 颜色 / 延迟都不同, 不会叠成一束
    const styles = new Set(wrapper.findAll('.confetti-piece').map(p => p.attributes('style')))
    expect(styles.size).toBeGreaterThan(20)
  })

  it('其它桌宠事件不会触发', async () => {
    const wrapper = mount(ConfettiBurst)
    petEmit('like')
    petEmit('idle')
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.confetti-layer').exists()).toBe(false)
  })

  it('关闭特效后不撒彩带', async () => {
    useAppStore().setEffects(false)
    const wrapper = mount(ConfettiBurst)
    petEmit('finish')
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.confetti-layer').exists()).toBe(false)
  })

  it('系统开启减少动态效果时不撒', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const wrapper = mount(ConfettiBurst)
    petEmit('finish')
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.confetti-layer').exists()).toBe(false)
  })

  it('彩带播完自动清理', async () => {
    vi.useFakeTimers()
    const wrapper = mount(ConfettiBurst)
    petEmit('finish')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.confetti-layer').exists()).toBe(true)

    await vi.advanceTimersByTimeAsync(3000)

    expect(wrapper.find('.confetti-layer').exists()).toBe(false)
  })
})
