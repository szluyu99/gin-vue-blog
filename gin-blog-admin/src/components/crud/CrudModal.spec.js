import { mount } from '@vue/test-utils'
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
})
