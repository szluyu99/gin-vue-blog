import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resetTiltMediaQueries, vTilt } from './tilt'

function makeCard() {
  const el = document.createElement('article')
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 })
  vTilt.mounted(el)
  return el
}

function stubPointerEnvironment() {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation(query => ({
    matches: query.includes('hover'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })))
}

describe('v-tilt', () => {
  beforeEach(() => {
    resetTiltMediaQueries()
  })

  it('按指针位置写倾斜角度与高光坐标', () => {
    stubPointerEnvironment()
    document.documentElement.dataset.effects = 'on'
    const el = makeCard()

    el.dispatchEvent(new MouseEvent('pointermove', { clientX: 200, clientY: 0 }))

    // 右上角: 向右转、向上仰, 高光在右上
    expect(el.style.getPropertyValue('--tilt-x')).toBe('2.00deg')
    expect(el.style.getPropertyValue('--tilt-y')).toBe('3.00deg')
    expect(el.style.getPropertyValue('--glare-x')).toBe('100.0%')
    expect(el.style.getPropertyValue('--glare-y')).toBe('0.0%')
    expect(el.classList.contains('tilt-card')).toBe(true)

    el.dispatchEvent(new MouseEvent('pointerleave'))
    expect(el.style.getPropertyValue('--tilt-x')).toBe('')

    vTilt.unmounted(el)
    vi.unstubAllGlobals()
    delete document.documentElement.dataset.effects
  })

  // 指针在卡片上移动会触发很多次, 媒体查询不能每次都重新建
  it('媒体查询只创建一次', () => {
    stubPointerEnvironment()
    document.documentElement.dataset.effects = 'on'
    const el = makeCard()

    for (let i = 0; i < 10; i++) {
      el.dispatchEvent(new MouseEvent('pointermove', { clientX: i * 10, clientY: i * 5 }))
    }
    expect(window.matchMedia).toHaveBeenCalledTimes(2)

    vTilt.unmounted(el)
    vi.unstubAllGlobals()
    delete document.documentElement.dataset.effects
  })

  // 以前 pointerleave 用的是现写的箭头函数, 卸载时只移除了 pointermove
  it('卸载时两个监听都按注册时的函数移除', () => {
    stubPointerEnvironment()
    const el = document.createElement('article')
    const add = vi.spyOn(el, 'addEventListener')
    const remove = vi.spyOn(el, 'removeEventListener')

    vTilt.mounted(el)
    vTilt.unmounted(el)

    for (const type of ['pointermove', 'pointerleave']) {
      const handler = add.mock.calls.find(c => c[0] === type)?.[1]
      expect(handler).toBeTypeOf('function')
      expect(remove).toHaveBeenCalledWith(type, handler)
    }

    vi.unstubAllGlobals()
  })

  it('关掉特效后不再响应指针', () => {
    stubPointerEnvironment()
    document.documentElement.dataset.effects = 'off'
    const el = makeCard()

    el.dispatchEvent(new MouseEvent('pointermove', { clientX: 200, clientY: 0 }))

    expect(el.style.getPropertyValue('--tilt-x')).toBe('')

    vTilt.unmounted(el)
    vi.unstubAllGlobals()
    delete document.documentElement.dataset.effects
  })
})
