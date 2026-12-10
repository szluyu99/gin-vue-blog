import { describe, expect, it, vi } from 'vitest'

import { vTilt } from './tilt'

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
