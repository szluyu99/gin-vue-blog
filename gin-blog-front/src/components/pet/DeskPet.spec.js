import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useAppStore } from '@/store'
import { mountLive2D } from '@/utils/live2d'
import { PET_HIDDEN_KEY, PET_MUTE_KEY, PET_POS_KEY, PET_SKIN_KEY, petEmit } from '@/utils/pet'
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

    wrapper = mountPet({ desk_pet_skin: 'ghost' })
    expect(wrapper.find('svg.pet-ghost').exists()).toBe(true)
    expect(wrapper.find('svg.pet-girl').exists()).toBe(false)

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
  it('没配 Live2D 地址时直接用看板娘', async () => {
    wrapper = mountPet({ desk_pet_skin: 'live2d', live2d_model: '' })
    await nextTick()
    expect(wrapper.vm.skinName).toBe('girl')
    expect(wrapper.find('svg.pet-girl').exists()).toBe(true)
    expect(wrapper.find('canvas').exists()).toBe(false)
    expect(wrapper.find('.pet-body').attributes('style')).toContain('width: 112px')
  })

  it('一声不吭地退回看板娘: Live2D 加载失败', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mountLive2D.mockRejectedValue(new Error('404'))
    wrapper = mountPet({ desk_pet_skin: 'live2d', live2d_model: '/live2d/x.model3.json' })
    await vi.waitFor(() => expect(wrapper.vm.skinFailed).toBe(true))
    await nextTick()
    expect(wrapper.find('svg.pet-girl').exists()).toBe(true)
    expect(wrapper.find('canvas').exists()).toBe(false)
    warn.mockRestore()
  })

  // 回归: 加载期间访客换了装, Live2D 的失败事件晚到。以前按事件到达时的
  // wantedSkin 记录, 会把已经换上的正常皮肤也拉黑, 桌宠突然回落成小猫
  it('加载失败只拉黑 live2d 本身', () => {
    wrapper = mountPet({ desk_pet_skin: 'live2d', live2d_model: '/live2d/x.model3.json' })
    wrapper.vm.visitorSkin = 'girl'

    wrapper.vm.onSkinError()

    expect(wrapper.vm.failedSkins.has('live2d')).toBe(true)
    expect(wrapper.vm.failedSkins.has('girl')).toBe(false)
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

  // 手机底部有常驻导航, 桌宠默认位置要往上让开, 否则被盖住一半
  it('窄屏位置让开底部导航', async () => {
    window.innerWidth = 390
    wrapper = mountPet()
    await nextTick()
    expect(wrapper.find('.desk-pet').attributes('style')).toContain('bottom: 64px')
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

  describe('后台配置', () => {
    it('大小按比例缩放, Live2D 画布也跟着变', async () => {
      wrapper = mountPet({ desk_pet_size: 'l' })
      expect(wrapper.vm.petSize).toEqual({ w: 140, h: 175 })
      expect(wrapper.find('.pet-body').attributes('style')).toContain('width: 140px')
      wrapper.unmount()

      mountLive2D.mockResolvedValue({ play: vi.fn(), destroy: vi.fn() })
      wrapper = mountPet({ desk_pet_size: 's', desk_pet_skin: 'live2d', live2d_model: '/m.model3.json' })
      await vi.waitFor(() => expect(mountLive2D).toHaveBeenCalled())
      expect(mountLive2D.mock.calls.at(-1)[2]).toEqual(expect.objectContaining({ width: 128, height: 176 }))
    })

    it('默认放右下时让出工具条那一列, 气泡往左展开', () => {
      wrapper = mountPet({ desk_pet_side: 'right' })
      expect(wrapper.vm.pos).toEqual({ x: 1280 - 112 - 72, y: 16 })
      wrapper.vm.say({ text: '你好', mood: 'idle' })
      return nextTick().then(() => {
        expect(wrapper.find('.pet-bubble').classes()).toContain('right-0')
      })
    })

    it('访客拖过的位置优先于后台默认位置', () => {
      localStorage.setItem(PET_POS_KEY, JSON.stringify({ x: 300, y: 40 }))
      wrapper = mountPet({ desk_pet_side: 'right' })
      expect(wrapper.vm.pos).toEqual({ x: 300, y: 40 })
    })

    it('手机端可以完全不显示, 也可以直接显示', () => {
      window.innerWidth = 390
      wrapper = mountPet({ desk_pet_mobile: 'hidden' })
      expect(wrapper.find('.desk-pet').exists()).toBe(false)
      wrapper.unmount()

      wrapper = mountPet({ desk_pet_mobile: 'shown' })
      expect(wrapper.find('.pet-body').exists()).toBe(true)
    })

    it('配置晚到时, 没自己选过的手机访客跟着后台走', async () => {
      window.innerWidth = 390
      wrapper = mountPet()
      expect(wrapper.find('.pet-body').exists()).toBe(false)
      useAppStore().blog_config = { ...useAppStore().blog_config, desk_pet_mobile: 'shown' }
      await nextTick()
      expect(wrapper.find('.pet-body').exists()).toBe(true)
    })

    it('点它说后台配的台词', async () => {
      wrapper = mountPet({ desk_pet_lines: '欢迎来玩\n记得常回来' })
      await wrapper.vm.poke(() => 0)
      await nextTick()
      expect(wrapper.find('.pet-bubble').text()).toBe('欢迎来玩')
    })

    it('开了一言时去取一句, 取不到就说本地台词', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ json: async () => ({ hitokoto: '山中何事' }) })
      wrapper = mountPet({ desk_pet_hitokoto: 'true', desk_pet_lines: '本地台词' })
      await wrapper.vm.poke(() => 0)
      await nextTick()
      expect(wrapper.find('.pet-bubble').text()).toBe('山中何事')

      // 太快再点不会再请求, 直接说本地的
      await wrapper.vm.poke(() => 0)
      await nextTick()
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(wrapper.find('.pet-bubble').text()).toBe('本地台词')

      vi.advanceTimersByTime(9000)
      fetchSpy.mockRejectedValue(new Error('net'))
      await wrapper.vm.poke(() => 0)
      await nextTick()
      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(wrapper.find('.pet-bubble').text()).toBe('本地台词')
      fetchSpy.mockRestore()
    })

    it('没开一言时不发请求', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch')
      wrapper = mountPet()
      await wrapper.vm.poke(() => 0)
      expect(fetchSpy).not.toHaveBeenCalled()
      fetchSpy.mockRestore()
    })
  })

  describe('访客偏好', () => {
    it('换装在可选形象里轮换, 刷新后保持', async () => {
      wrapper = mountPet()
      await wrapper.find('button[aria-label="换个形象"]').trigger('click')
      expect(wrapper.find('svg.pet-cat').exists()).toBe(true)
      expect(localStorage.getItem(PET_SKIN_KEY)).toBe('cat')
      expect(wrapper.find('.pet-bubble').text()).toContain('小猫')
      wrapper.unmount()

      wrapper = mountPet()
      expect(wrapper.vm.skinName).toBe('cat')
    })

    it('后台不允许换装时没有按钮, 本地存的选择也不生效', () => {
      localStorage.setItem(PET_SKIN_KEY, 'cat')
      wrapper = mountPet({ desk_pet_visitor_skin: 'false' })
      expect(wrapper.find('button[aria-label="换个形象"]').exists()).toBe(false)
      expect(wrapper.vm.skinName).toBe('girl')
    })

    it('存的是没配好的 Live2D 时回落到后台形象', () => {
      localStorage.setItem(PET_SKIN_KEY, 'live2d')
      wrapper = mountPet({ desk_pet_skin: 'cat' })
      expect(wrapper.vm.skinName).toBe('cat')
    })

    it('静音后只换表情不冒气泡, 刷新后保持', async () => {
      wrapper = mountPet()
      await wrapper.find('button[aria-label="让桌宠安静"]').trigger('click')
      expect(localStorage.getItem(PET_MUTE_KEY)).toBe('1')

      petEmit('like')
      await nextTick()
      expect(wrapper.vm.mood).toBe('happy')
      expect(wrapper.find('.pet-bubble').exists()).toBe(false)
      wrapper.unmount()

      wrapper = mountPet()
      expect(wrapper.vm.muted).toBe(true)
      await wrapper.find('button[aria-label="让桌宠说话"]').trigger('click')
      expect(wrapper.find('.pet-bubble').text()).toContain('说话')
    })
  })
})

describe('桌宠细节打磨', () => {
  let wrapper
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    window.innerWidth = 1280
    window.innerHeight = 768
    routeState.name = 'Home'
    routeState.path = '/'
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 7, 10, 0, 0))
  })
  afterEach(() => {
    wrapper?.unmount()
    vi.useRealTimers()
  })

  it('拖到顶部时气泡改到下方, 不然飞出屏幕', async () => {
    wrapper = mountPet()
    const body = wrapper.find('.pet-body')
    const fire = async (type, clientX = 0, clientY = 0) => {
      body.element.dispatchEvent(new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true }))
      await nextTick()
    }
    wrapper.vm.say({ text: '你好', mood: 'idle' })
    await nextTick()
    expect(wrapper.find('.pet-bubble').classes()).toContain('bottom-full')

    await fire('pointerdown', 0, 0)
    await fire('pointermove', 0, -700)
    await fire('pointerup')
    expect(wrapper.vm.pos.y).toBe(768 - 140)
    expect(wrapper.find('.pet-bubble').classes()).toContain('top-full')
    expect(wrapper.find('.pet-bubble').classes()).not.toContain('bottom-full')
  })

  it('加载失败的 Live2D 不再出现在换装轮换里', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mountLive2D.mockRejectedValue(new Error('404'))
    wrapper = mountPet({ desk_pet_skin: 'live2d', live2d_model: '/live2d/x.model3.json' })
    await vi.waitFor(() => expect(wrapper.vm.skinFailed).toBe(true))
    await nextTick()
    expect(wrapper.find('.desk-pet').exists()).toBe(true)
    expect(wrapper.find('svg.pet-girl').exists()).toBe(true)

    // 访客换装跳过坏掉的 Live2D: 看板娘 -> 小猫 -> 小幽灵 -> 看板娘, 不会喊「换成 Live2D 啦」
    await wrapper.find('button[aria-label="换个形象"]').trigger('click')
    expect(wrapper.vm.skinName).toBe('cat')
    await wrapper.find('button[aria-label="换个形象"]').trigger('click')
    expect(wrapper.vm.skinName).toBe('ghost')
    expect(wrapper.find('.pet-bubble').text()).toBe('换成小幽灵啦')
    await wrapper.find('button[aria-label="换个形象"]').trigger('click')
    expect(wrapper.vm.skinName).toBe('girl')
    expect(wrapper.find('.pet-bubble').text()).toBe('换成看板娘啦')
    expect(mountLive2D).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('配置晚到把 Live2D 画布改大时重新适配, 模型不被拉扁', async () => {
    const resize = vi.fn()
    mountLive2D.mockResolvedValue({ play: vi.fn(), destroy: vi.fn(), resize })
    wrapper = mountPet({ desk_pet_skin: 'live2d', live2d_model: '/m.model3.json' })
    await vi.waitFor(() => expect(mountLive2D).toHaveBeenCalled())
    useAppStore().blog_config = { ...useAppStore().blog_config, desk_pet_size: 'l' }
    await nextTick()
    await vi.waitFor(() => expect(resize).toHaveBeenCalledWith(200, 275))
    expect(mountLive2D).toHaveBeenCalledTimes(1)
  })

  it('读不到 localStorage 也能正常站起来(隐私模式)', async () => {
    const spies = ['getItem', 'setItem'].map(m => vi.spyOn(Storage.prototype, m).mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    }))
    wrapper = mountPet()
    expect(wrapper.find('.pet-body').exists()).toBe(true)
    await wrapper.find('button[aria-label="隐藏桌宠"]').trigger('click')
    expect(wrapper.find('.pet-body').exists()).toBe(false)
    spies.forEach(s => s.mockRestore())
  })

  it('留言板 / 友链这类页面说对应的话', async () => {
    routeState.name = 'MessageBoard'
    routeState.path = '/messageboard'
    wrapper = mountPet()
    vi.advanceTimersByTime(1600)
    await nextTick()
    expect(wrapper.find('.pet-bubble').text()).toContain('留言')
  })
})

describe('键盘和无障碍', () => {
  let wrapper
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    window.innerWidth = 1280
    window.innerHeight = 768
    routeState.name = 'Home'
    routeState.path = '/'
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 7, 10, 0, 0))
  })
  afterEach(() => {
    wrapper?.unmount()
    vi.useRealTimers()
  })

  it('方向键挪动桌宠并记住位置, 不会让页面跟着滚', async () => {
    wrapper = mountPet()
    expect(wrapper.vm.pos).toEqual({ x: 16, y: 16 })
    expect(wrapper.find('button[aria-label="回到原位"]').exists()).toBe(false)

    const body = wrapper.find('.pet-body')
    const press = async (key) => {
      const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      body.element.dispatchEvent(ev)
      await nextTick()
      return ev
    }

    const ev = await press('ArrowRight')
    expect(ev.defaultPrevented).toBe(true)
    expect(wrapper.vm.pos).toEqual({ x: 32, y: 16 })
    await press('ArrowUp')
    expect(wrapper.vm.pos).toEqual({ x: 32, y: 32 })
    expect(JSON.parse(localStorage.getItem(PET_POS_KEY))).toEqual({ x: 32, y: 32 })

    // 挪到边界不会跑出去
    for (let i = 0; i < 10; i++)
      await press('ArrowDown')
    expect(wrapper.vm.pos.y).toBe(0)
    expect(wrapper.find('button[aria-label="回到原位"]').exists()).toBe(true)

    // 别的键不拦, 页面该怎么滚怎么滚
    expect((await press('a')).defaultPrevented).toBe(false)
  })

  it('按 Home 键或点「回到原位」按钮都回到后台配的默认位置, 并清掉记住的位置', async () => {
    wrapper = mountPet({ desk_pet_side: 'right' })
    const home = { x: 1280 - 112 - 72, y: 16 }
    expect(wrapper.vm.pos).toEqual(home)

    const body = wrapper.find('.pet-body')
    body.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    await nextTick()
    expect(wrapper.vm.pos.x).toBe(home.x - 16)

    body.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
    await nextTick()
    expect(wrapper.vm.pos).toEqual(home)
    expect(localStorage.getItem(PET_POS_KEY)).toBeNull()
    expect(wrapper.find('.pet-bubble').text()).toContain('老地方')
    expect(wrapper.find('button[aria-label="回到原位"]').exists()).toBe(false)

    // 按钮也能用: 拖走再点
    const fire = async (type, clientX = 0, clientY = 0) => {
      body.element.dispatchEvent(new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true }))
      await nextTick()
    }
    await fire('pointerdown', 100, 500)
    await fire('pointermove', 60, 460)
    await fire('pointerup')
    expect(wrapper.vm.pos.x).toBe(home.x - 40)

    await wrapper.find('button[aria-label="回到原位"]').trigger('click')
    expect(wrapper.vm.pos).toEqual(home)
    expect(localStorage.getItem(PET_POS_KEY)).toBeNull()
  })

  it('上次拖过的位置, 这次一进来就有「回到原位」', () => {
    localStorage.setItem(PET_POS_KEY, JSON.stringify({ x: 300, y: 40 }))
    wrapper = mountPet()
    expect(wrapper.find('button[aria-label="回到原位"]').exists()).toBe(true)
  })
})

describe('审阅修复', () => {
  let wrapper
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    window.innerWidth = 1280
    window.innerHeight = 768
    routeState.name = 'Home'
    routeState.path = '/'
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 7, 10, 0, 0))
  })
  afterEach(() => {
    wrapper?.unmount()
    vi.useRealTimers()
  })

  // 带 pointerId 的指针事件: 手机会同时上报多个触点
  const fireOn = async (el, type, pointerId, clientX = 0, clientY = 0) => {
    el.dispatchEvent(Object.assign(new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true }), { pointerId }))
    await nextTick()
  }

  it('收起一分钟后叫出来, 气泡收完表情回到待机, 不会一直笑脸', async () => {
    wrapper = mountPet()
    await wrapper.find('button[aria-label="隐藏桌宠"]').trigger('click')
    vi.advanceTimersByTime(65_000)
    await wrapper.find('button[aria-label="叫出桌宠"]').trigger('click')
    expect(wrapper.vm.asleep).toBe(false)
    vi.advanceTimersByTime(6100)
    await nextTick()
    expect(wrapper.vm.mood).toBe('idle')
  })

  it('第二根手指碰到桌宠不会打断正在进行的拖动, 也不会误说话', async () => {
    wrapper = mountPet()
    const el = wrapper.find('.pet-body').element
    await fireOn(el, 'pointerdown', 1, 100, 500)
    await fireOn(el, 'pointerdown', 2, 10, 10)
    await fireOn(el, 'pointerup', 2)
    expect(wrapper.find('.pet-bubble').exists()).toBe(false)
    await fireOn(el, 'pointermove', 1, 150, 450)
    await fireOn(el, 'pointerup', 1)
    expect(wrapper.vm.pos).toEqual({ x: 66, y: 66 })
    expect(JSON.parse(localStorage.getItem(PET_POS_KEY))).toEqual({ x: 66, y: 66 })
  })

  it('pointercancel 不算点了一下; 拖到一半被取消会停在当前位置', async () => {
    wrapper = mountPet()
    const el = wrapper.find('.pet-body').element
    await fireOn(el, 'pointerdown', 1, 100, 500)
    await fireOn(el, 'pointercancel', 1)
    expect(wrapper.find('.pet-bubble').exists()).toBe(false)

    await fireOn(el, 'pointerdown', 1, 100, 500)
    await fireOn(el, 'pointermove', 1, 150, 450)
    await fireOn(el, 'pointercancel', 1)
    expect(JSON.parse(localStorage.getItem(PET_POS_KEY))).toEqual({ x: 66, y: 66 })
  })

  it('配置晚到不会把访客刚点的隐藏又撤销', async () => {
    window.innerWidth = 390
    wrapper = mountPet()
    await wrapper.find('button[aria-label="叫出桌宠"]').trigger('click')
    await wrapper.find('button[aria-label="隐藏桌宠"]').trigger('click')
    useAppStore().blog_config = { ...useAppStore().blog_config, desk_pet_mobile: 'shown' }
    await nextTick()
    expect(wrapper.find('.pet-body').exists()).toBe(false)
  })

  it('隐藏和叫出时键盘焦点跟着走, 不掉回页面顶部', async () => {
    wrapper = mountPet()
    await wrapper.find('button[aria-label="隐藏桌宠"]').trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(wrapper.find('button[aria-label="叫出桌宠"]').element)
    await wrapper.find('button[aria-label="叫出桌宠"]').trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(wrapper.find('.pet-body').element)
  })
})
