import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'

import SideTools from './SideTools.vue'

const { push } = vi.hoisted(() => ({ push: vi.fn() }))
const routeState = vi.hoisted(() => ({ name: 'Home' }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => ({ push }),
}))
vi.mock('@/api', () => ({
  default: { getRandomArticle: vi.fn() },
}))

function labels(wrapper) {
  return wrapper.findAll('button.side-tool').map(b => b.attributes('aria-label'))
}

describe('右下角工具条', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    push.mockReset()
    api.getRandomArticle.mockReset()
  })

  it('阅读字号只在文章页出现', () => {
    routeState.name = 'Home'
    expect(labels(mount(SideTools)).some(l => l.includes('阅读字号'))).toBe(false)

    routeState.name = 'Article'
    expect(labels(mount(SideTools)).some(l => l.includes('阅读字号'))).toBe(true)
  })

  // 手机顶栏已经有调色板, 工具条上的主题 / 明暗按钮只在宽屏显示, 免得叠一列压住卡片
  it('主题与明暗按钮只在宽屏显示, 回到顶部始终显示', () => {
    routeState.name = 'Home'
    const buttons = mount(SideTools).findAll('button.side-tool')
    const byLabel = l => buttons.find(b => b.attributes('aria-label').includes(l))

    expect(byLabel('主题设置').classes()).toContain('hidden')
    expect(byLabel('模式').classes()).toContain('hidden')
    expect(byLabel('回到顶部').classes()).not.toContain('hidden')
  })
})

// 随便逛逛: 不在前端挑文章, 只拿后端的随机 id 然后走正常详情页
it('随便逛逛: 拉到随机 id 后跳到文章页', async () => {
  routeState.name = 'Home'
  api.getRandomArticle.mockResolvedValue({ data: { id: 42 } })
  const wrapper = mount(SideTools)

  const button = wrapper.findAll('button.side-tool').find(b => b.attributes('aria-label') === '随便逛逛')
  await button.trigger('click')
  await flushPromises()

  expect(api.getRandomArticle).toHaveBeenCalledTimes(1)
  expect(push).toHaveBeenCalledWith('/article/42')
  wrapper.unmount()
})

// 回到顶部按钮外圈的进度环: 滚到一半时 --scroll-p 大约是 0.5
it('回到顶部按钮带阅读进度环', async () => {
  routeState.name = 'Home'
  Object.defineProperty(window, 'innerHeight', { value: 1000, configurable: true })
  Object.defineProperty(window, 'scrollY', { value: 500, configurable: true })
  Object.defineProperty(window, 'pageYOffset', { value: 500, configurable: true })
  Object.defineProperty(document.documentElement, 'scrollTop', { value: 500, configurable: true })
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 2000, configurable: true })

  const wrapper = mount(SideTools, { attachTo: document.body })
  window.dispatchEvent(new Event('scroll'))
  await vi.waitFor(() => {
    const ring = wrapper.find('.scroll-ring')
    expect(ring.exists()).toBe(true)
    const value = Number(ring.attributes('style').match(/--scroll-p: ([0-9.]+)/)?.[1])
    expect(value).toBeGreaterThan(0.45)
    expect(value).toBeLessThan(0.55)
  })
  wrapper.unmount()
})
