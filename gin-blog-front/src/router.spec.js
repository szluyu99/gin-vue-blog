import { describe, expect, it } from 'vitest'
import { router } from './router'

describe('路由滚动行为', () => {
  const scrollBehavior = to => router.options.scrollBehavior(to, {}, null)

  it('普通跳转回到页面顶部', () => {
    expect(scrollBehavior({ query: {} })).toEqual({ left: 0, top: 0 })
  })

  // 回归: 返回 top: 0 会把评论组件刚定位到的位置拉回顶部
  it('带 ?comment= 时不接管滚动, 交给评论组件定位', () => {
    expect(scrollBehavior({ query: { comment: '14' } })).toBe(false)
  })
})

describe('路由分享元信息', () => {
  const meta = path => router.resolve(path).meta

  it('公开页面都有描述, 分享卡片不会是空的', () => {
    for (const path of ['/search', '/archives', '/categories', '/categories/1', '/tags', '/tags/1', '/talks', '/talk/1', '/links', '/about', '/message']) {
      expect(meta(path).description, path).toBeTruthy()
    }
  })

  // 个人中心 / 通知 / 重置密码带上登录态或一次性 code, 不应该被搜索引擎收录
  it('私有页面标 noindex', () => {
    for (const path of ['/user', '/notifications', '/reset-password', '/404']) {
      expect(meta(path).robots, path).toBe('noindex')
    }
  })
})
