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

  // 重试在途时按钮要置灰并改文案, 也点不出第二次请求
  it('重试在途时按钮置灰, 不重复触发', async () => {
    const wrapper = mount(LoadFailed, { props: { loading: true } })
    const button = wrapper.get('button')

    expect(button.attributes('disabled')).toBeDefined()
    expect(button.text()).toContain('加载中')
    await button.trigger('click')
    expect(wrapper.emitted('retry')).toBeUndefined()
  })
})
