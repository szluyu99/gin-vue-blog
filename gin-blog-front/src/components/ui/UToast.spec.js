import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import UToast from './UToast.vue'

function mountToast(props = {}) {
  return mount(UToast, { props: { closeable: true, ...props }, attachTo: document.body })
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('前台提示条', () => {
  it('提示容器是 live region, 读屏能自动念出新消息', async () => {
    const wrapper = mountToast()
    wrapper.vm.success('保存成功')
    await new Promise(r => setTimeout(r, 150))

    const region = document.body.querySelector('[role="status"]')
    expect(region).toBeTruthy()
    expect(region.getAttribute('aria-live')).toBe('polite')
    expect(region.textContent).toContain('保存成功')

    wrapper.unmount()
  })

  it('关闭按钮有可访问名称, 点一下能移掉这条提示', async () => {
    const wrapper = mountToast()
    wrapper.vm.error('上传失败')
    await new Promise(r => setTimeout(r, 150))

    const button = document.body.querySelector('[role="status"] button')
    expect(button.getAttribute('aria-label')).toBe('关闭提示')
    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await new Promise(r => setTimeout(r, 50))

    expect(document.body.querySelector('[role="status"]').textContent).not.toContain('上传失败')

    wrapper.unmount()
  })
})
