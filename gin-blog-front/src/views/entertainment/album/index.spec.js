import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import AlbumPage from './index.vue'

const push = vi.fn()

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRouter: () => ({ push }),
}))

function mountPage() {
  return mount(AlbumPage, {
    global: {
      stubs: {
        BannerPage: {
          props: ['title'],
          template: '<div><h1>{{ title }}</h1><slot /></div>',
        },
        RouterLink: {
          props: ['to'],
          template: '<a :href="to"><slot /></a>',
        },
      },
    },
  })
}

describe('相册占位页', () => {
  beforeEach(() => push.mockReset())

  // 相册只是还没做, 不是被禁; 直接打开旧链接的人不该以为账号 / 页面出了问题
  it('说明还在整理, 不说「禁止访问」', () => {
    const wrapper = mountPage()
    expect(wrapper.text()).toContain('相册还在整理中')
    expect(wrapper.text()).not.toContain('禁止访问')
    expect(wrapper.find('a[href="/talks"]').text()).toBe('去看看说说')
  })

  it('点「回到首页」跳首页', async () => {
    const wrapper = mountPage()
    await wrapper.findAll('button').find(b => b.text().includes('回到首页')).trigger('click')
    expect(push).toHaveBeenCalledWith('/')
  })
})
