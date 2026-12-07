import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mountLive2D } from '@/utils/live2d'
import PetLive2D from './PetLive2D.vue'

vi.mock('@/utils/live2d', () => ({
  mountLive2D: vi.fn(),
}))

const flush = () => new Promise(r => setTimeout(r))

describe('桌宠的 Live2D 皮肤', () => {
  let ctrl
  beforeEach(() => {
    ctrl = { play: vi.fn(), destroy: vi.fn() }
    mountLive2D.mockReset().mockResolvedValue(ctrl)
  })

  it('按地址加载模型, 加载完才显示', async () => {
    const wrapper = mount(PetLive2D, { props: { modelUrl: '/live2d/a/a.model3.json', width: 160, height: 220 } })
    expect(wrapper.find('canvas').attributes('style')).toContain('opacity: 0')
    await flush()

    expect(mountLive2D).toHaveBeenCalledWith(
      wrapper.find('canvas').element,
      '/live2d/a/a.model3.json',
      expect.objectContaining({ width: 160, height: 220 }),
    )
    expect(wrapper.vm.ready).toBe(true)
    expect(wrapper.find('canvas').attributes('style')).toContain('opacity: 1')
    wrapper.unmount()
    expect(ctrl.destroy).toHaveBeenCalled()
  })

  it('心情映射到模型的动作组', async () => {
    const wrapper = mount(PetLive2D, { props: { modelUrl: '/m.model3.json' } })
    await flush()

    await wrapper.setProps({ mood: 'happy' })
    expect(ctrl.play).toHaveBeenLastCalledWith('TapBody')
    await wrapper.setProps({ mood: 'sleepy' })
    expect(ctrl.play).toHaveBeenLastCalledWith('Idle')
  })

  it('没配地址或加载失败都抛 error, 交给桌宠退回自绘形象', async () => {
    const empty = mount(PetLive2D, { props: { modelUrl: '' } })
    await flush()
    expect(empty.emitted('error')).toHaveLength(1)
    expect(mountLive2D).not.toHaveBeenCalled()

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mountLive2D.mockRejectedValue(new Error('404'))
    const broken = mount(PetLive2D, { props: { modelUrl: '/missing.model3.json' } })
    await flush()
    expect(broken.emitted('error')).toHaveLength(1)
    warn.mockRestore()
  })

  it('加载期间被卸载(访客点了隐藏)也会销毁, 不留 WebGL 上下文', async () => {
    let resolve
    mountLive2D.mockReturnValue(new Promise(r => (resolve = r)))
    const wrapper = mount(PetLive2D, { props: { modelUrl: '/m.model3.json' } })
    wrapper.unmount()
    resolve(ctrl)
    await flush()
    expect(ctrl.destroy).toHaveBeenCalled()
  })
})

describe('加载 Cubism Core', () => {
  // 每条用例拿一份新的模块, 模块里缓存的加载 Promise 不会串
  const real = (path) => {
    vi.resetModules()
    return vi.importActual(path)
  }

  afterEach(() => {
    delete window.Live2DCubismCore
    document.head.querySelectorAll('script[src*="cubism"]').forEach(s => s.remove())
  })

  it('已加载时直接返回; 否则插入一次 script, 失败后可以重试', async () => {
    const { loadCubismCore: load } = await real('@/utils/live2d')

    window.Live2DCubismCore = {}
    await expect(load('/live2d/cubism.js')).resolves.toBeUndefined()
    expect(document.head.querySelector('script[src*="cubism"]')).toBeNull()
    delete window.Live2DCubismCore

    const first = load('/live2d/cubism.js')
    const again = load('/live2d/cubism.js')
    const scripts = document.head.querySelectorAll('script[src*="cubism"]')
    expect(scripts).toHaveLength(1) // 并发调用只插一次
    scripts[0].onerror()
    await expect(first).rejects.toThrow('加载失败')
    await expect(again).rejects.toThrow('加载失败')

    const retry = load('/live2d/cubism.js')
    const next = document.head.querySelectorAll('script[src*="cubism"]')
    expect(next).toHaveLength(2) // 失败后会重新插入
    window.Live2DCubismCore = {}
    next[1].onload()
    await expect(retry).resolves.toBeUndefined()
  })

  it('脚本加载了但没有运行时也算失败', async () => {
    const { loadCubismCore: load } = await real('@/utils/live2d')
    const p = load('/live2d/cubism-empty.js')
    document.head.querySelector('script[src*="cubism-empty"]').onload()
    await expect(p).rejects.toThrow('没有找到运行时')
  })
})
