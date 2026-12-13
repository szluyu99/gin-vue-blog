import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'

import NotFound from './404.vue'

const push = vi.fn()
const back = vi.fn()

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRouter: () => ({ push, back }),
}))
vi.mock('@/api', () => ({
  default: { getRandomArticle: vi.fn() },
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
  beforeEach(() => {
    push.mockReset()
    back.mockReset()
    api.getRandomArticle.mockReset()
    vi.restoreAllMocks()
  })

  it('给出原因说明和两个出口, 不再只有一句「资源不存在」', () => {
    const wrapper = mountPage()
    expect(wrapper.text()).toContain('404 资源不存在')
    expect(wrapper.text()).toContain('页面可能被删除了')
    expect(wrapper.find('a[href="/search"]').text()).toBe('搜索文章')
  })

  // 从站内链接误入 404 时返回上一页; 直接打开时 history 只有一条, 退回首页
  it('有浏览历史时返回上一页, 没有时回首页', async () => {
    const length = vi.spyOn(window.history, 'length', 'get').mockReturnValue(3)
    const wrapper = mountPage()
    await wrapper.findAll('button').find(b => b.text().includes('返回上一页')).trigger('click')
    expect(back).toHaveBeenCalled()

    length.mockReturnValue(1)
    await wrapper.findAll('button').find(b => b.text().includes('返回上一页')).trigger('click')
    expect(back).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('/')
  })

  it('点「回到首页」跳首页', async () => {
    const wrapper = mountPage()
    await wrapper.findAll('button').find(b => b.text().includes('回到首页')).trigger('click')
    expect(push).toHaveBeenCalledWith('/')
  })

  // 迷路时不必再翻目录: 骰子随机送一篇公开文章
  it('点「随便逛逛」拉到随机 id 后跳文章', async () => {
    api.getRandomArticle.mockResolvedValue({ data: { id: 12 } })
    const wrapper = mountPage()
    await wrapper.findAll('button').find(b => b.text().includes('随便逛逛')).trigger('click')
    await flushPromises()

    expect(api.getRandomArticle).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledWith('/article/12')
  })

  // 部署在子路径时插图不能去站点根目录找
  it('插图跟随构建的 base', () => {
    vi.stubEnv('BASE_URL', '/blog/')
    try {
      expect(mountPage().find('img[alt="页面不存在"]').attributes('src')).toBe('/blog/images/404.svg')
    }
    finally {
      vi.unstubAllEnvs()
    }
  })
})
