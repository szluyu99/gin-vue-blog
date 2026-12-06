import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SideTools from './SideTools.vue'

const routeState = vi.hoisted(() => ({ name: 'Home' }))
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
}))

function labels(wrapper) {
  return wrapper.findAll('button.side-tool').map(b => b.attributes('aria-label'))
}

describe('右下角工具条', () => {
  beforeEach(() => setActivePinia(createPinia()))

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
