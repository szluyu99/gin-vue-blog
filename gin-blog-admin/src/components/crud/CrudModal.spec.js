import { mount } from '@vue/test-utils'
import { NModal } from 'naive-ui'
import { afterEach, describe, expect, it } from 'vitest'

import CrudModal from './CrudModal.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('后台弹窗', () => {
  it('role=dialog 带上标题作为可访问名称', async () => {
    // 回归: NModal 只渲染了角色和标题文字, 没把它们关联起来, 读屏打开弹窗念不出名字
    const wrapper = mount(CrudModal, {
      props: { visible: true, title: '修改用户' },
      slots: { default: '<input aria-label="用户名">' },
      attachTo: document.body,
    })
    await new Promise(r => setTimeout(r))

    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).toBeTruthy()
    expect(dialog.getAttribute('aria-label')).toBe('修改用户')

    wrapper.unmount()
  })

  // 回归: 保存请求在途时点取消 / 遮罩 / Esc 能关掉弹窗, 但请求照常提交;
  // 成功回调还会把随后打开的新弹窗一起关掉
  it('保存请求在途时不能关闭弹窗', async () => {
    const wrapper = mount(CrudModal, {
      props: { visible: true, title: '修改用户', loading: true },
      attachTo: document.body,
    })
    await new Promise(r => setTimeout(r))

    const modal = wrapper.findComponent(NModal)
    expect(modal.props('maskClosable')).toBe(false)
    expect(modal.props('closeOnEsc')).toBe(false)
    expect(modal.props('closable')).toBe(false)

    const cancel = [...document.body.querySelectorAll('button')].find(b => b.textContent.includes('取消'))
    expect(cancel).toBeTruthy()
    cancel.click()
    await new Promise(r => setTimeout(r))
    expect(wrapper.emitted('update:visible')).toBeUndefined()

    // 请求结束后恢复关闭能力
    await wrapper.setProps({ loading: false })
    cancel.click()
    await new Promise(r => setTimeout(r))
    expect(wrapper.emitted('update:visible')?.at(-1)).toEqual([false])

    wrapper.unmount()
  })
})
