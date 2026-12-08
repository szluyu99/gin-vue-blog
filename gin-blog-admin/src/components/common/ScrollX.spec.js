import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ScrollX from './ScrollX.vue'

// jsdom 里所有元素宽度都是 0, 手动撑出「内容比容器宽」的几何值
function setWidth(el, width) {
  Object.defineProperty(el, 'offsetWidth', { value: width, configurable: true })
}

async function mountOverflow() {
  const wrapper = mount(ScrollX, { slots: { default: '<div>标签</div>' } })
  setWidth(wrapper.find('.wrapper').element, 100)
  setWidth(wrapper.find('.content').element, 300)
  window.dispatchEvent(new Event('resize'))
  // refreshIsOverflow 是 200ms 防抖
  vi.advanceTimersByTime(200)
  await wrapper.vm.$nextTick()
  return wrapper
}

describe('横向滚动条', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  // 箭头原来把 { wheelDelta } 传给按 e.deltaY 算的函数, 取到 undefined 变成 NaN,
  // 点右箭头时内容一动不动
  it('点右箭头内容向左移动, 不会算出 NaN', async () => {
    const wrapper = await mountOverflow()

    const right = wrapper.find('button.right')
    expect(right.attributes('aria-label')).toBe('向右滚动')
    await right.trigger('click')

    const style = wrapper.find('.content').attributes('style')
    expect(style).toContain('-120px')
    expect(style).not.toContain('NaN')
  })

  it('箭头是可聚焦的按钮', async () => {
    const wrapper = await mountOverflow()

    expect(wrapper.find('button.left').attributes('aria-label')).toBe('向左滚动')
    expect(wrapper.find('button.left').attributes('type')).toBe('button')
  })
})
