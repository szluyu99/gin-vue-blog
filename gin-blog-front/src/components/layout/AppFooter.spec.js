import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useAppStore } from '@/store'
import AppFooter from './AppFooter.vue'

describe('页脚', () => {
  beforeEach(() => setActivePinia(createPinia()))

  // 以前写死「2022 By 阵、雨」, 别人部署出来页脚还是原作者
  it('作者和起始年份来自站点配置', () => {
    const store = useAppStore()
    store.blog_config = { ...store.blog_config, website_author: '小明', website_createtime: '2020-05-01' }
    const wrapper = mount(AppFooter)

    expect(wrapper.text()).toContain('By 小明')
    expect(wrapper.text()).toContain(`2020 - ${new Date().getFullYear()}`)
    expect(wrapper.text()).not.toContain('阵、雨')
  })

  it('没有备案号时不渲染空链接, 建站时间无效时只显示今年', () => {
    const store = useAppStore()
    store.blog_config = { ...store.blog_config, website_createtime: '' }
    const wrapper = mount(AppFooter)

    expect(wrapper.find('a').exists()).toBe(false)
    expect(wrapper.text()).toContain(String(new Date().getFullYear()))
    expect(wrapper.text()).not.toContain(' - ')
  })

  it('配了备案号时显示链接', () => {
    const store = useAppStore()
    store.blogInfo = { ...store.blogInfo, blog_config: { website_record: '粤ICP备123号' } }
    const wrapper = mount(AppFooter)

    expect(wrapper.find('a').text()).toBe('粤ICP备123号')
  })
})
