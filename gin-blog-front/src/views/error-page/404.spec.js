import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import NotFound from './404.vue'

const push = vi.fn()

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRouter: () => ({ push }),
}))

function mountPage() {
  return mount(NotFound, {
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

describe('404 页面', () => {
  beforeEach(() => push.mockReset())

  it('给出原因说明和两个出口, 不再只有一句「资源不存在」', () => {
    const wrapper = mountPage()
    expect(wrapper.text()).toContain('404 资源不存在')
    expect(wrapper.text()).toContain('页面可能被删除了')
    expect(wrapper.find('a[href="/search"]').text()).toBe('搜索文章')
  })

  it('点「回到首页」跳首页', async () => {
    const wrapper = mountPage()
    await wrapper.findAll('button').find(b => b.text().includes('回到首页')).trigger('click')
    expect(push).toHaveBeenCalledWith('/')
  })
})
