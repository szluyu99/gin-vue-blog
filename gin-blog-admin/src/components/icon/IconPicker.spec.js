import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import IconPicker from './IconPicker.vue'

function mountPicker(value = '') {
  return mount(IconPicker, { props: { value } })
}

describe('icon picker', () => {
  // 回归: 以前手动输入只在 500ms 防抖里 emit, 输入后马上点「确定」
  // 会按旧图标保存; 组件在防抖触发前卸载, 这次输入也会被丢掉
  it('手动输入图标名立即同步给父组件', async () => {
    const wrapper = mountPicker('old')

    await wrapper.find('input').setValue('ic:outline-settings')

    expect(wrapper.emitted('update:value').at(-1)).toEqual(['ic:outline-settings'])
  })
})
