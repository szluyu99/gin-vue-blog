import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import UDrawer from './UDrawer.vue'

function mountDrawer(props = {}) {
  return mount(UDrawer, {
    props: { modelValue: false, ...props },
    slots: { default: '<a href="/x">菜单项</a>' },
    attachTo: document.body,
  })
}

function panel() {
  return document.body.querySelector('[role="dialog"]')
}

afterEach(() => {
  document.body.innerHTML = ''
  document.body.style.overflow = ''
})

describe('前台抽屉', () => {
  it('关闭时 inert + aria-hidden, 打开时放开', async () => {
    const wrapper = mountDrawer()

    expect(panel().hasAttribute('inert')).toBe(true)
    expect(panel().getAttribute('aria-hidden')).toBe('true')
    expect(panel().getAttribute('aria-modal')).toBeNull()

    await wrapper.setProps({ modelValue: true })

    expect(panel().hasAttribute('inert')).toBe(false)
    expect(panel().getAttribute('aria-hidden')).toBeNull()
    expect(panel().getAttribute('aria-modal')).toBe('true')
    wrapper.unmount()
  })

  it('按 Esc 关闭, 并抛出 update:modelValue 与 close', async () => {
    const wrapper = mountDrawer({ modelValue: true })

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))

    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('关闭后还原打开前的 body overflow, 并监听解绑', async () => {
    document.body.style.overflow = 'scroll'
    const wrapper = mountDrawer()

    await wrapper.setProps({ modelValue: true })
    expect(document.body.style.overflow).toBe('hidden')

    await wrapper.setProps({ modelValue: false })
    expect(document.body.style.overflow).toBe('scroll')

    // 组件已经关了, Esc 不应该再抛事件
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    wrapper.unmount()
  })

  it('打开状态下卸载也会还原 overflow', async () => {
    document.body.style.overflow = 'scroll'
    const wrapper = mountDrawer({ modelValue: true })
    expect(document.body.style.overflow).toBe('hidden')

    wrapper.unmount()
    expect(document.body.style.overflow).toBe('scroll')
  })

  it('两个抽屉先后打开再依次关闭后还原原值, 不会永久锁死', async () => {
    document.body.style.overflow = 'scroll'
    const first = mountDrawer()
    const second = mountDrawer()

    await first.setProps({ modelValue: true })
    await second.setProps({ modelValue: true })
    expect(document.body.style.overflow).toBe('hidden')

    await first.setProps({ modelValue: false })
    expect(document.body.style.overflow).toBe('hidden')

    await second.setProps({ modelValue: false })
    expect(document.body.style.overflow).toBe('scroll')

    first.unmount()
    second.unmount()
  })

  it('打开时把焦点移进抽屉, 关闭后回到触发按钮', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = '菜单'
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountDrawer()
    await wrapper.setProps({ modelValue: true })
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()

    expect(panel().contains(document.activeElement)).toBe(true)

    await wrapper.setProps({ modelValue: false })
    expect(document.activeElement).toBe(trigger)
    wrapper.unmount()
  })
})
