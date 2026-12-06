import { describe, expect, it } from 'vitest'

import { menus } from '@/mock/data'

/*
KeepAlive 的 include 按「组件名」匹配, 而 include 里放的是路由名, 路由名就是后台菜单名
(store/modules/permission.js 的 buildRoutes)。页面组件没写 defineOptions({ name }) 时,
后台把该菜单的「缓存」打开也不会生效 —— 原来「页面管理」就是这样。

这里按种子菜单逐个找到对应的页面组件, 要求组件名 == 菜单名。
*/
const modules = import.meta.glob('./**/index.vue', { eager: true })

function componentOf(menu) {
  const path = menu.component === 'Layout' ? menu.path : menu.component
  return modules[`.${path}/index.vue`]?.default
}

const all = menus.filter(m => m.component && m.component !== 'Layout' && !m.is_external)

// 一个组件只能有一个名字: 多个菜单共用同一页面时 (发布文章 / 修改文章 共用写作页),
// 只按第一个菜单校验, 其余的必须是隐藏菜单 (不会出现在侧栏里让人去勾「缓存」)
const seen = new Set()
const pages = []
const shared = []
for (const m of all) {
  (seen.has(m.component) ? shared : pages).push(m)
  seen.add(m.component)
}

describe('页面组件名与菜单名一致 (KeepAlive 依赖它)', () => {
  it('种子菜单都能找到页面组件', () => {
    const missing = pages.filter(m => !componentOf(m)).map(m => m.component)
    expect(missing).toEqual([])
  })

  it('共用页面的其余菜单都是隐藏菜单', () => {
    expect(shared.filter(m => !m.is_hidden).map(m => m.name)).toEqual([])
  })

  it.each(pages.map(m => [m.name, m]))('%s', (name, menu) => {
    expect(componentOf(menu)?.name).toBe(name)
  })
})
