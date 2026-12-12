import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import TalkingCarousel from './TalkingCarousel.vue'

vi.mock('@/api', () => ({
  default: {
    getTalks: vi.fn(),
  },
}))

// 一言接口会真的发请求, 测试里固定住, 别让网络进来
vi.mock('@/utils', () => ({
  getOneSentence: vi.fn().mockResolvedValue('一言文案'),
  getRandomSentence: vi.fn(() => '内置文案'),
}))

// 默认的 RouterLink 桩不渲染插槽, 句子会消失; 这里给一个能渲染文字的替身
const LINK_STUB = { props: ['to'], template: '<a :href="to"><slot /></a>' }

describe('首页说说轮播', () => {
  beforeEach(() => {
    api.getTalks.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('有说说时轮播真实内容, 而不是一言', async () => {
    api.getTalks.mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 1, content: '第一条说说' }, { id: 2, content: '第二条说说' }], total: 2 },
    })
    vi.useFakeTimers()

    const wrapper = mount(TalkingCarousel, { global: { stubs: { RouterLink: LINK_STUB } } })
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('第一条说说')

    // 5 秒后轮到第二条
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.text()).toContain('第二条说说')
  })

  // 触屏没有悬停, 靠按钮暂停 / 继续自动轮播
  it('可以手动暂停轮播', async () => {
    api.getTalks.mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 1, content: '第一条说说' }, { id: 2, content: '第二条说说' }], total: 2 },
    })
    vi.useFakeTimers()

    const wrapper = mount(TalkingCarousel, { global: { stubs: { RouterLink: LINK_STUB } } })
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('第一条说说')

    const pause = wrapper.find('[data-carousel-pause]')
    expect(pause.attributes('aria-pressed')).toBe('false')
    await pause.trigger('click')

    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.text()).toContain('第一条说说')
    expect(wrapper.find('[data-carousel-pause]').attributes('aria-pressed')).toBe('true')

    // 继续后恢复轮播
    await wrapper.find('[data-carousel-pause]').trigger('click')
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.text()).toContain('第二条说说')
  })

  // 点当前句子能直接进那条说说的详情, 不用先点箭头再找
  it('当前句子链接到对应说说', async () => {
    api.getTalks.mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 1, content: '第一条说说' }, { id: 2, content: '第二条说说' }], total: 2 },
    })
    vi.useFakeTimers()

    const wrapper = mount(TalkingCarousel, { global: { stubs: { RouterLink: LINK_STUB } } })
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.find('a[href="/talk/1"]').exists()).toBe(true)

    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.find('a[href="/talk/2"]').exists()).toBe(true)
  })

  it('鼠标悬停或键盘聚焦时暂停轮播, 离开后继续', async () => {
    api.getTalks.mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 1, content: '第一条说说' }, { id: 2, content: '第二条说说' }], total: 2 },
    })
    vi.useFakeTimers()

    const wrapper = mount(TalkingCarousel, { global: { stubs: { RouterLink: LINK_STUB } } })
    await vi.advanceTimersByTimeAsync(0)
    const card = wrapper.find('.card-view')

    await card.trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(15000)
    expect(wrapper.text()).toContain('第一条说说')

    await card.trigger('mouseleave')
    await card.trigger('focusin')
    await vi.advanceTimersByTimeAsync(15000)
    expect(wrapper.text()).toContain('第一条说说')

    await card.trigger('focusout')
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.text()).toContain('第二条说说')
  })

  it('标签页在后台时不轮播', async () => {
    api.getTalks.mockResolvedValue({
      code: 0,
      data: { page_data: [{ id: 1, content: '第一条说说' }, { id: 2, content: '第二条说说' }], total: 2 },
    })
    vi.useFakeTimers()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)

    const wrapper = mount(TalkingCarousel, { global: { stubs: { RouterLink: LINK_STUB } } })
    await vi.advanceTimersByTimeAsync(0)
    hidden.mockReturnValue(true)
    await vi.advanceTimersByTimeAsync(15000)
    expect(wrapper.text()).toContain('第一条说说')

    hidden.mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.text()).toContain('第二条说说')
    hidden.mockRestore()
  })

  it('没有说说时退回一言兜底', async () => {
    api.getTalks.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    vi.useFakeTimers()

    const wrapper = mount(TalkingCarousel, { global: { stubs: { RouterLink: LINK_STUB } } })
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('一言文案')
  })

  it('没有无名按钮; 进入说说页的箭头有可读名称', async () => {
    api.getTalks.mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    const wrapper = mount(TalkingCarousel, { global: { stubs: { RouterLink: { template: '<a v-bind="$attrs"><slot /></a>' } } } })
    await wrapper.vm.$nextTick()

    // 原来左边的聊天图标是个空 <button>, 读屏会念出一个没有名字的按钮
    expect(wrapper.findAll('button').filter(b => !b.text() && !b.attributes('aria-label'))).toHaveLength(0)
    expect(wrapper.find('a').attributes('aria-label')).toBe('查看全部说说')
  })

  // 系统减少动态效果时不自动换内容; 首条仍然正常显示
  it('系统减少动效时不创建自动轮播定时器', async () => {
    api.getTalks.mockResolvedValue({ code: 0, data: { page_data: [{ content: '说说一' }], total: 1 } })
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
    const setInterval = vi.spyOn(globalThis, 'setInterval')
    setInterval.mockClear()

    const wrapper = mount(TalkingCarousel)
    await vi.waitFor(() => expect(wrapper.text()).toContain('说说一'))
    await Promise.resolve()

    expect(setInterval).not.toHaveBeenCalled()
    setInterval.mockRestore()
    vi.unstubAllGlobals()
    wrapper.unmount()
  })

  // 接口还没回来就切走: onUnmounted 先跑了, 这时不能再建定时器, 否则永远没人清
  it('接口返回前卸载不再创建轮播定时器', async () => {
    let resolveTalks
    api.getTalks.mockImplementation(() => new Promise((resolve) => {
      resolveTalks = resolve
    }))
    const setInterval = vi.spyOn(globalThis, 'setInterval')
    setInterval.mockClear()

    const wrapper = mount(TalkingCarousel)
    wrapper.unmount()
    resolveTalks({ code: 0, data: { page_data: [{ content: '说说一' }] } })
    await vi.waitFor(() => expect(api.getTalks).toHaveBeenCalled())
    await Promise.resolve()
    await Promise.resolve()

    expect(setInterval).not.toHaveBeenCalled()
    setInterval.mockRestore()
  })
})
