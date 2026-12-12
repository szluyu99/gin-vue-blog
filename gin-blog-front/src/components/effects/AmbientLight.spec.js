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

  it('渲染一层错开延迟的漂浮光点', () => {
    const wrapper = mountLayer()
    const motes = wrapper.findAll('.ambient-mote')

    expect(motes).toHaveLength(12)
    // 每颗的横向位置都不同, 不会叠成一条线
    const styles = new Set(motes.map(m => m.attributes('style')))
    expect(styles.size).toBe(12)
    expect(motes[0].attributes('style')).toContain('left: 6%')
  })

  it('深色模式铺一层星点, 切回浅色就收掉', async () => {
    const store = useAppStore()
    store.$patch({ theme: 'dark' })
    const wrapper = mountLayer()

    const stars = wrapper.findAll('.ambient-star')
    expect(stars).toHaveLength(22)
    // 位置 / 周期 / 大小错开, 不会同时亮同时灭
    expect(new Set(stars.map(s => s.attributes('style'))).size).toBe(22)
    // 隔一阵划过一颗流星, 同一层只放一颗
    expect(wrapper.findAll('.ambient-meteor')).toHaveLength(1)

    store.$patch({ theme: 'light' })
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.ambient-star')).toHaveLength(0)
    expect(wrapper.findAll('.ambient-meteor')).toHaveLength(0)
  })

  it('森林风格飘落黄绿两色树叶, 换成别的风格就收掉', async () => {
    const store = useAppStore()
    store.$patch({ style: 'forest' })
    const wrapper = mountLayer()

    const leaves = wrapper.findAll('.ambient-leaf')
    expect(leaves).toHaveLength(8)
    expect(new Set(leaves.map(l => l.attributes('style'))).size).toBe(8)
    // 黄绿交替, 不是一色到底
    const colors = new Set(leaves.map(l => l.attributes('style').match(/--leaf-color: ([^;]+)/)?.[1]))
    expect(colors.size).toBeGreaterThanOrEqual(5)

    store.$patch({ style: 'sky' })
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.ambient-leaf')).toHaveLength(0)
  })

  it('初雪风格飘落雪点, 换成别的风格就收掉', async () => {
    const store = useAppStore()
    store.$patch({ style: 'snow' })
    const wrapper = mountLayer()

    const snow = wrapper.findAll('.ambient-snow')
    expect(snow).toHaveLength(14)
    expect(new Set(snow.map(s => s.attributes('style'))).size).toBe(14)

    store.$patch({ style: 'sky' })
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.ambient-snow')).toHaveLength(0)
  })

  // 琥珀主题配几片金色小叶, 和蜜糖棕的主色呼应
  it('琥珀风格飘落金色小叶, 换成别的风格就收掉', async () => {
    const store = useAppStore()
    store.$patch({ style: 'amber' })
    const wrapper = mountLayer()

    const leaves = wrapper.findAll('.ambient-ginkgo')
    expect(leaves).toHaveLength(8)
    expect(new Set(leaves.map(l => l.attributes('style'))).size).toBe(8)
    // 金色深浅交替, 不是一片同色
    const colors = new Set(leaves.map(l => l.attributes('style').match(/--ginkgo-color: ([^;]+)/)?.[1]))
    expect(colors.size).toBeGreaterThanOrEqual(4)

    store.$patch({ style: 'sky' })
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.ambient-ginkgo')).toHaveLength(0)
  })

  it('樱花风格额外飘落花瓣, 换成别的风格就收掉', async () => {
    const store = useAppStore()
    store.$patch({ style: 'sakura' })
    const wrapper = mountLayer()

    const petals = wrapper.findAll('.ambient-petal')
    expect(petals).toHaveLength(10)
    // 每片的起点 / 周期 / 摆动都错开, 不会同步成一排雨点
    expect(new Set(petals.map(p => p.attributes('style'))).size).toBe(10)

    store.$patch({ style: 'sky' })
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.ambient-petal')).toHaveLength(0)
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
