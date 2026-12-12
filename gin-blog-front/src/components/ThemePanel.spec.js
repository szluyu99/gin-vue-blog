import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { setReadMarkEnabled } from '@/composables/useReadHistory'
import { useAppStore } from '@/store'
import { THEME_STYLES } from '@/utils/theme'
import ThemePanel from './ThemePanel.vue'

describe('主题面板', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    setReadMarkEnabled(true)
    document.documentElement.classList.remove('dark')
    delete document.documentElement.dataset.effects
    delete document.documentElement.dataset.readingFont
  })

  function mountOpen() {
    const store = useAppStore()
    store.setThemePanelFlag(true)
    const wrapper = mount(ThemePanel, { attachTo: document.body })
    return { store, wrapper }
  }

  it('关着的时候不渲染', () => {
    const wrapper = mount(ThemePanel)
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('列出全部风格, 当前风格标成选中', async () => {
    const { wrapper } = mountOpen()
    await wrapper.vm.$nextTick()

    const options = wrapper.findAll('[data-style-option]')
    expect(options).toHaveLength(THEME_STYLES.length)
    expect(wrapper.find('[data-style-option="sky"]').attributes('aria-checked')).toBe('true')
    wrapper.unmount()
  })

  // 风格多起来后给一个骰子: 随机换一套, 不会选中当前这套
  it('随机按钮换到另一套有效风格', async () => {
    const { store, wrapper } = mountOpen()
    await wrapper.vm.$nextTick()
    const before = store.style

    await wrapper.find('button[aria-label="随机切换主题风格"]').trigger('click')

    expect(store.style).not.toBe(before)
    expect(THEME_STYLES.map(item => item.key)).toContain(store.style)
    expect(document.documentElement.dataset.style).toBe(store.style)
    wrapper.unmount()
  })

  it('点风格和明暗会改 store 与根元素', async () => {
    const { store, wrapper } = mountOpen()
    await wrapper.vm.$nextTick()

    await wrapper.find('[data-style-option="forest"]').trigger('click')
    expect(store.style).toBe('forest')
    expect(document.documentElement.dataset.style).toBe('forest')

    const dark = wrapper.findAll('[role="radio"]').find(b => b.text().includes('深色'))
    await dark.trigger('click')
    expect(store.theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    wrapper.unmount()
  })

  // 正文可以切宋体, 只影响文章正文
  it('正文字体可以切换', async () => {
    const { wrapper } = mountOpen()
    const store = useAppStore()
    expect(store.readingFont).toBe('sans')

    await wrapper.find('[data-font-option="serif"]').trigger('click')

    expect(store.readingFont).toBe('serif')
    expect(document.documentElement.dataset.readingFont).toBe('serif')
    expect(wrapper.find('[data-font-option="serif"]').attributes('aria-pressed')).toBe('true')
  })

  // 朗读语速三档, 点一下存进 store
  it('朗读语速可以切换', async () => {
    const { wrapper } = mountOpen()
    const store = useAppStore()
    expect(store.speechRate).toBe(1)

    await wrapper.find('[data-speech-rate="1.2"]').trigger('click')

    expect(store.speechRate).toBe(1.2)
    expect(wrapper.find('[data-speech-rate="1.2"]').attributes('aria-pressed')).toBe('true')
  })

  // 已读标记可以整体关掉, 记录本身不动
  it('可以关掉已读标记', async () => {
    const { wrapper } = mountOpen()
    const toggle = wrapper.find('[data-mark-read-toggle]')
    expect(toggle.attributes('aria-checked')).toBe('true')

    await toggle.trigger('click')

    expect(toggle.attributes('aria-checked')).toBe('false')
    expect(localStorage.getItem('blog-mark-read')).toBe('off')
  })

  // 阅读设置调乱了可以一键恢复, 不影响主题风格 / 明暗
  it('可以恢复阅读默认设置', async () => {
    const { wrapper } = mountOpen()
    const store = useAppStore()
    const click = async selector => (await wrapper.find(selector)).trigger('click')

    await click('[data-font-option="serif"]')
    await click('[data-speech-rate="1.2"]')
    await click('[data-mark-read-toggle]')
    expect(store.readingFont).toBe('serif')
    expect(store.speechRate).toBe(1.2)
    expect(store.markRead).toBeUndefined()

    await click('[data-reset-reading]')

    expect(store.readingFont).toBe('sans')
    expect(store.speechRate).toBe(1)
    expect(document.documentElement.dataset.readingFont).toBe('sans')
    expect(localStorage.getItem('blog-mark-read')).toBe('on')
    expect(wrapper.find('[data-mark-read-toggle]').attributes('aria-checked')).toBe('true')
  })

  // 特效开关: 关掉后只隐藏装饰层, 主题色与排版不变; 状态同步到根元素供 CSS 使用
  it('特效开关切换 store 与根元素', async () => {
    const { store, wrapper } = mountOpen()
    await wrapper.vm.$nextTick()

    const toggle = wrapper.find('[data-effects-toggle]')
    expect(toggle.attributes('aria-checked')).toBe('true')

    await toggle.trigger('click')
    expect(store.effects).toBe(false)
    expect(document.documentElement.dataset.effects).toBe('off')
    expect(wrapper.find('[data-effects-toggle]').attributes('aria-checked')).toBe('false')
    wrapper.unmount()
  })

  it('esc 关闭面板', async () => {
    const { store, wrapper } = mountOpen()
    await wrapper.vm.$nextTick()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(store.themePanelFlag).toBe(false)
    wrapper.unmount()
  })

  // 关闭后焦点要回到打开前的元素, 否则落回 body, 下次 Tab 从文档顶部重来
  it('关闭后焦点回到打开前的元素', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = '调色板'
    document.body.appendChild(trigger)
    trigger.focus()

    const store = useAppStore()
    const wrapper = mount(ThemePanel, { attachTo: document.body })
    store.setThemePanelFlag(true)
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(document.activeElement).not.toBe(trigger)

    store.setThemePanelFlag(false)
    await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(trigger)

    trigger.remove()
    wrapper.unmount()
  })
})
