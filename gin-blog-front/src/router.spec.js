import { describe, expect, it } from 'vitest'
import { applyRouteMeta, router } from './router'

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

  // 同路径换页码用 replace, 不能把列表页自己写的「分类 - 后端」退回通用标题
  describe('applyRouteMeta', () => {
    const to = { path: '/categories/1', query: { page: '2' }, meta: { title: '分类' } }

    it('只改同一路径的 query 时保留页面自己的标题', () => {
      document.title = '分类 - 后端'
      applyRouteMeta(to, { path: '/categories/1', name: 'CategoryArticles' })
      expect(document.title).toBe('分类 - 后端')
    })

    it('换页面时按路由 meta 重设标题', () => {
      document.title = '分类 - 后端'
      applyRouteMeta(to, { path: '/tags/1', name: 'TagArticles' })
      expect(document.title).toBe('分类')
    })

    it('首次进入时即使路径相同也重设标题', () => {
      document.title = 'index.html 里的旧标题'
      applyRouteMeta({ path: '/', meta: {} }, { path: '/' })
      expect(document.title).not.toBe('index.html 里的旧标题')
    })
  })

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
