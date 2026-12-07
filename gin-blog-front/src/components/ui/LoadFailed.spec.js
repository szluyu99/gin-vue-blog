import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import LoadFailed from './LoadFailed.vue'

describe('加载失败提示', () => {
  it('用 alert 角色说明失败原因, 点按钮发出重试', async () => {
    const wrapper = mount(LoadFailed)

    expect(wrapper.get('[role="alert"]').text()).toContain('加载失败')
    expect(wrapper.text()).toContain('请稍后再试')

    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })

  it('文案可以按页面覆盖', () => {
    const wrapper = mount(LoadFailed, { props: { title: '文章没加载出来', hint: '检查一下网络' } })
    expect(wrapper.text()).toContain('文章没加载出来')
    expect(wrapper.text()).toContain('检查一下网络')
  })
})
