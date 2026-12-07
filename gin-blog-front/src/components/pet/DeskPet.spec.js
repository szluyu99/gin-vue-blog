import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useAppStore } from '@/store'
import { mountLive2D } from '@/utils/live2d'
import { PET_HIDDEN_KEY, PET_POS_KEY, petEmit } from '@/utils/pet'
import DeskPet from './DeskPet.vue'

vi.mock('@/utils/live2d', () => ({ mountLive2D: vi.fn() }))

const routeState = vi.hoisted(() => ({ name: 'Home', path: '/' }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
}))

function mountPet(config = {}) {
  const app = useAppStore()
  app.blog_config = { ...app.blog_config, ...config }
  return mount(DeskPet, { attachTo: document.body })
}

describe('桌宠', () => {
  let wrapper
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    window.innerWidth = 1280
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 7, 10, 0, 0)) // 上午, 不触发深夜台词
  })
  afterEach(() => {
    wrapper?.unmount()
    vi.useRealTimers()
  })

  it('默认开启; 后台关掉后不渲染', () => {
    wrapper = mountPet()
    expect(wrapper.find('.pet-body').exists()).toBe(true)
    wrapper.unmount()

    wrapper = mountPet({ is_desk_pet: 'false' })
    expect(wrapper.find('.desk-pet').exists()).toBe(false)
  })

  it('进来先打招呼, 收到点赞事件会开心', async () => {
    wrapper = mountPet()
    vi.advanceTimersByTime(1600)
    await nextTick()
    expect(wrapper.find('.pet-bubble').text()).toContain('早上好')

    petEmit('like')
    await nextTick()
    expect(wrapper.vm.mood).toBe('happy')
    expect(wrapper.find('.pet-bubble').text()).toContain('点赞')
    expect(wrapper.find('[data-eyes="happy"]').exists()).toBe(true)

    // 气泡过一会儿自己收起, 表情回到待机
    vi.advanceTimersByTime(6100)
    await nextTick()
    expect(wrapper.find('.pet-bubble').exists()).toBe(false)
    expect(wrapper.vm.mood).toBe('idle')
  })

  // 文章页一进来就报阅读时长, 随后的问候不能把它盖掉
  it('已经说过话就不再打招呼', async () => {
    wrapper = mountPet()
    petEmit('article', { minutes: 7 })
    await nextTick()
    vi.advanceTimersByTime(1600)
    await nextTick()
    expect(wrapper.find('.pet-bubble').text()).toContain('7 分钟')
  })

  it('后台选了小猫就换成小猫皮肤, 台词带口癖; 未知皮肤退回看板娘', async () => {
    wrapper = mountPet({ desk_pet_skin: 'cat' })
    expect(wrapper.find('svg.pet-cat').exists()).toBe(true)
    expect(wrapper.find('svg.pet-girl').exists()).toBe(false)

    petEmit('like')
    await nextTick()
    expect(wrapper.find('.pet-cat').attributes('data-mood')).toBe('happy')
    expect(wrapper.find('[data-tail="up"]').exists()).toBe(true)
    expect(wrapper.find('.pet-bubble').text()).toMatch(/喵～$/)
    wrapper.unmount()

    wrapper = mountPet({ desk_pet_skin: 'dragon' })
    expect(wrapper.find('svg.pet-girl').exists()).toBe(true)
  })

  it('选 Live2D 皮肤时用后台填的模型地址, 画布更大', async () => {
    mountLive2D.mockResolvedValue({ play: vi.fn(), destroy: vi.fn() })
    wrapper = mountPet({ desk_pet_skin: 'live2d', live2d_model: '/live2d/h/h.model3.json' })
    await vi.dynamicImportSettled?.()
    expect(wrapper.find('canvas.pet-live2d').exists()).toBe(true)
    expect(mountLive2D.mock.calls[0][1]).toBe('/live2d/h/h.model3.json')
    expect(wrapper.find('.pet-body').attributes('style')).toContain('width: 160px')
  })

  // 素材没放好 / 模型地址写错时, 桌宠不能消失, 退回自绘看板娘
  it('没配 Live2D 地址或加载失败时退回看板娘', async () => {
    wrapper = mountPet({ desk_pet_skin: 'live2d', live2d_model: '' })
    await nextTick()
    await nextTick()
    expect(wrapper.vm.skinFailed).toBe(true)
    expect(wrapper.find('svg.pet-girl').exists()).toBe(true)
    expect(wrapper.find('canvas').exists()).toBe(false)
    expect(wrapper.find('.pet-body').attributes('style')).toContain('width: 112px')
  })

  it('小猫三种表情都画得出来', async () => {
    wrapper = mountPet({ desk_pet_skin: 'cat' })
    for (const mood of ['idle', 'happy', 'sleepy']) {
      wrapper.vm.say({ text: 'x', mood })
      await nextTick()
      expect(wrapper.find(`.pet-cat [data-eyes="${mood}"]`).exists()).toBe(true)
    }
  })

  it('一分钟没操作就打瞌睡, 有操作时醒过来', async () => {
    wrapper = mountPet()
    vi.advanceTimersByTime(65_000)
    await nextTick()
    expect(wrapper.vm.asleep).toBe(true)
    expect(wrapper.vm.mood).toBe('sleepy')

    window.dispatchEvent(new Event('keydown'))
    await nextTick()
    expect(wrapper.vm.asleep).toBe(false)
    expect(wrapper.find('.pet-bubble').text()).toContain('回来')
  })

  it('隐藏后只剩召唤按钮, 刷新后仍然隐藏', async () => {
    wrapper = mountPet()
    await wrapper.find('button[aria-label="隐藏桌宠"]').trigger('click')
    expect(wrapper.find('.pet-body').exists()).toBe(false)
    expect(localStorage.getItem(PET_HIDDEN_KEY)).toBe('1')
    wrapper.unmount()

    wrapper = mountPet()
    expect(wrapper.find('.pet-body').exists()).toBe(false)
    await wrapper.find('button[aria-label="叫出桌宠"]').trigger('click')
    expect(wrapper.find('.pet-body').exists()).toBe(true)
    expect(localStorage.getItem(PET_HIDDEN_KEY)).toBe('0')
  })

  it('窄屏默认收起, 不挡正文', () => {
    window.innerWidth = 390
    wrapper = mountPet()
    expect(wrapper.find('.pet-body').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="叫出桌宠"]').exists()).toBe(true)
  })

  it('拖动会移动并记住位置; 不拖只点一下会说话', async () => {
    wrapper = mountPet()
    const body = wrapper.find('.pet-body')

    // jsdom 的 trigger 改不了 clientX, 直接派发带坐标的事件
    const fire = async (type, clientX = 0, clientY = 0) => {
      body.element.dispatchEvent(new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true }))
      await nextTick()
    }

    await fire('pointerdown', 100, 500)
    await fire('pointermove', 150, 450)
    await fire('pointerup')
    // y 是离底部的距离: 鼠标往上拖 50, 离底部就远 50
    expect(wrapper.vm.pos).toEqual({ x: 66, y: 66 })
    expect(JSON.parse(localStorage.getItem(PET_POS_KEY))).toEqual({ x: 66, y: 66 })
    expect(wrapper.find('.desk-pet').attributes('style')).toContain('left: 66px')

    await fire('pointerdown', 10, 10)
    await fire('pointerup')
    expect(wrapper.find('.pet-bubble').exists()).toBe(true)
  })

  it('读到长文章末尾只夸一次', async () => {
    routeState.name = 'Article'
    routeState.path = '/article/1'
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 5000 })
    wrapper = mountPet()

    const scrollTo = async (y) => {
      Object.defineProperty(window, 'scrollY', { configurable: true, value: y })
      Object.defineProperty(window, 'pageYOffset', { configurable: true, value: y })
      document.documentElement.scrollTop = y
      window.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(50)
      await nextTick()
      await nextTick()
    }
    await scrollTo(100)
    expect(wrapper.find('.pet-bubble').exists()).toBe(false)

    await scrollTo(4600)
    expect(wrapper.find('.pet-bubble').text()).toContain('读完啦')

    wrapper.vm.say({ text: '别的话', mood: 'idle' })
    await scrollTo(4000)
    await scrollTo(4700)
    expect(wrapper.find('.pet-bubble').text()).toBe('别的话')

    delete document.documentElement.scrollHeight
    routeState.name = 'Home'
    routeState.path = '/'
  })
})
