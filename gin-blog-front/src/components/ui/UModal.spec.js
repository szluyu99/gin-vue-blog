import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import UModal from './UModal.vue'

function mountModal(props = {}) {
  return mount(UModal, {
    props: { modelValue: false, ...props },
    slots: { default: '<input aria-label="用户名"><button>提交</button>' },
    attachTo: document.body,
  })
}

function dialog() {
  return document.body.querySelector('[role="dialog"]')
}

function backdrop() {
  return document.body.querySelector('.min-h-full')
}

afterEach(() => {
  document.body.innerHTML = ''
  document.body.style.overflow = ''
})

describe('前台弹窗', () => {
  it('以打开状态挂载时也锁滚动并把焦点放进弹窗 (全局弹窗按需挂载)', async () => {
    const wrapper = mountModal({ modelValue: true })
    await new Promise(r => setTimeout(r))

    expect(document.body.style.overflow).toBe('hidden')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('用户名')
    wrapper.unmount()
  })

  it('关闭时对读屏隐藏, 打开后成为 modal dialog', async () => {
    const wrapper = mountModal()
    const overlay = dialog().closest('[aria-hidden="true"]')

    expect(overlay).not.toBeNull()
    expect(dialog().hasAttribute('aria-modal')).toBe(false)

    await wrapper.setProps({ modelValue: true })

    expect(dialog().getAttribute('aria-modal')).toBe('true')
    expect(document.body.querySelector('[aria-hidden="true"]')).toBeNull()
    wrapper.unmount()
  })

  it('关闭按钮有可读名称', () => {
    const wrapper = mountModal({ modelValue: true })
    expect(document.body.querySelector('button[aria-label="关闭"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('点弹窗外面的空白关闭弹窗', async () => {
    const wrapper = mountModal({ modelValue: true })

    backdrop().dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('按 Esc 关闭, 不可关闭时不响应', async () => {
    const wrapper = mountModal({ modelValue: true })
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()

    const fixed = mountModal({ modelValue: true, dismissible: false })
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(fixed.emitted('update:modelValue')).toBeUndefined()
    fixed.unmount()
  })

  it('打开时锁滚动并聚焦输入框, 关闭后还原', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = '打开'
    document.body.appendChild(trigger)
    trigger.focus()
    document.body.style.overflow = 'scroll'

    const wrapper = mountModal()
    await wrapper.setProps({ modelValue: true })
    await wrapper.vm.$nextTick()

    expect(document.body.style.overflow).toBe('hidden')
    expect(document.activeElement.getAttribute('aria-label')).toBe('用户名')

    await wrapper.setProps({ modelValue: false })

    expect(document.body.style.overflow).toBe('scroll')
    expect(document.activeElement).toBe(trigger)
    wrapper.unmount()
  })

  it('两个弹窗切换(先开新的再关旧的)后滚动恢复, 不会永久锁死', async () => {
    // 登录 -> 注册 / 忘记密码: 新的先打开, 旧的后关闭
    document.body.style.overflow = 'scroll'
    const first = mountModal()
    const second = mountModal()

    await first.setProps({ modelValue: true })
    await second.setProps({ modelValue: true })
    expect(document.body.style.overflow).toBe('hidden')

    // 关掉底下的那个: 上面还开着, 仍要保持锁定
    await first.setProps({ modelValue: false })
    expect(document.body.style.overflow).toBe('hidden')

    await second.setProps({ modelValue: false })
    expect(document.body.style.overflow).toBe('scroll')

    first.unmount()
    second.unmount()
  })
})
