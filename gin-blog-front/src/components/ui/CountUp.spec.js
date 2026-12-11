import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import CountUp from './CountUp.vue'

describe('数字滚动', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('初值直接显示, 不从 0 再滚一遍', () => {
    const wrapper = mount(CountUp, { props: { value: 42 } })
    expect(wrapper.text()).toBe('42')
  })

  it('值变化时缓动到新值, 中间是过渡数字', async () => {
    const wrapper = mount(CountUp, { props: { value: 10, duration: 200 } })
    await wrapper.setProps({ value: 100 })

    await new Promise(resolve => setTimeout(resolve, 60))
    const mid = Number(wrapper.text())
    expect(mid).toBeGreaterThan(10)
    expect(mid).toBeLessThan(100)

    await vi.waitFor(() => expect(wrapper.text()).toBe('100'), { timeout: 1500 })
  })

  it('系统开启减少动效时直接跳到新值', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const wrapper = mount(CountUp, { props: { value: 10 } })
    await wrapper.setProps({ value: 88 })

    expect(wrapper.text()).toBe('88')
  })

  it('负数归零, 不显示 -1 这类异常计数', async () => {
    const wrapper = mount(CountUp, { props: { value: 5, duration: 0 } })
    await wrapper.setProps({ value: -3 })

    expect(wrapper.text()).toBe('0')
  })
})
