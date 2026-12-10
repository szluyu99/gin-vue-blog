import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useAppStore } from '@/store'
import AmbientLight from './AmbientLight.vue'

function mountLayer() {
  return mount(AmbientLight)
}

describe('氛围光', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('渲染两层漂移柔光和一个跟随指针的聚光', () => {
    const wrapper = mountLayer()
    const layer = wrapper.find('.ambient-layer')

    expect(layer.exists()).toBe(true)
    // 纯装饰: 读屏和点击都不该碰到它
    expect(layer.attributes('aria-hidden')).toBe('true')
    expect(layer.findAll('.ambient-blob')).toHaveLength(2)
    expect(layer.find('.ambient-spot').exists()).toBe(true)
  })

  it('关闭特效后不再跟随指针', async () => {
    const store = useAppStore()
    store.setEffects(false)
    const wrapper = mountLayer()
    const layer = wrapper.find('.ambient-layer').element

    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 20 }))
    await wrapper.vm.$nextTick()

    // 聚光的初始位置由 applySpot 写过一次, 指针事件不应该再改它
    expect(layer.style.getPropertyValue('--spot-x')).toBe('50.00%')
    expect(layer.style.getPropertyValue('--spot-y')).toBe('30.00%')
  })
})
