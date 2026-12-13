import { describe, expect, it, vi } from 'vitest'
import { applyRouteMeta, backendOnlyRedirect, createHistory, prefetchLink, prefetchRoute, router } from './router'

describe('路由滚动行为', () => {
  const scrollBehavior = (to, from = {}) => router.options.scrollBehavior(to, from, null)

  it('普通跳转回到页面顶部', () => {
    expect(scrollBehavior({ path: '/search', query: {} })).toEqual({ left: 0, top: 0 })
  })

  // 回归: 返回 top: 0 会把评论组件刚定位到的位置拉回顶部
  it('同一篇文章内带 ?comment= 时不接管滚动, 交给评论组件定位', () => {
    expect(scrollBehavior({ path: '/article/1', query: { comment: '14' } }, { path: '/article/1' })).toBe(false)
  })

  // 回归: 从通知页跨页跳带 ?comment= 的文章时, 评论可能找不到, 不能沿用旧页面滚动位置
  it('从别的页面跳带 ?comment= 的链接仍回到顶部', () => {
    expect(scrollBehavior({ path: '/article/2', query: { comment: '55' } }, { path: '/notifications' }))
      .toEqual({ left: 0, top: 0 })
  })
})

describe('后退恢复滚动位置', () => {
  // 页面必须已经能滚到目标位置, 否则浏览器会夹到页面底部;
  // 数据异步加载时等它长高再滚 (最多 400ms)
  it('有 savedPosition 时恢复离开时的位置', async () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 3000 })
    try {
      const pos = router.options.scrollBehavior(
        { path: '/', query: {} },
        { path: '/article/1' },
        { left: 0, top: 800 },
      )
      await expect(pos).resolves.toEqual({ left: 0, top: 800 })
    }
    finally {
      delete document.documentElement.scrollHeight
    }
  })
})

describe('详情路由只接受数字 id', () => {
  it('数字 id 正常匹配详情页', () => {
    expect(router.resolve('/article/12').name).toBe('Article')
    expect(router.resolve('/talk/3').name).toBe('TalkDetail')
  })

  // 回归: 非数字 id 后端返回参数错误, 详情页只会显示「重新加载」, 重试永远失败
  it('非数字 id 交给 404 兜底路由', () => {
    for (const path of ['/article/hello', '/article/1.5', '/talk/abc']) {
      const resolved = router.resolve(path)
      expect(resolved.name, path).toBe('NotFound')
      expect(resolved.matched.at(-1).redirect, path).toBe('/404')
    }
  })

  // 0 查不到文章 / 说说; 01 会被后端 Atoi 成 1, 同一篇内容出现两个地址
  it('文章 / 说说 id 只接受正整数', () => {
    for (const path of ['/article/0', '/article/01', '/talk/0', '/talk/01']) {
      const resolved = router.resolve(path)
      expect(resolved.name, path).toBe('NotFound')
      expect(resolved.matched.at(-1).redirect, path).toBe('/404')
    }
  })

  // 分类 / 标签只接受正整数: 非数字后端绑定失败会永久停在重试页;
  // 0 / 01 会被后端当成「不过滤 / 1」, 和页面上的「不存在」自相矛盾
  it('分类 / 标签 id 只接受正整数', () => {
    expect(router.resolve('/categories/12').name).toBe('CategoryArticles')
    expect(router.resolve('/tags/3').name).toBe('TagArticles')
    for (const path of ['/categories/abc', '/categories/0', '/categories/01', '/tags/abc', '/tags/0', '/tags/01']) {
      const resolved = router.resolve(path)
      expect(resolved.name, path).toBe('NotFound')
      expect(resolved.matched.at(-1).redirect, path).toBe('/404')
    }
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

describe('站内链接预取', () => {
  // 同一页面的懒加载函数只预取一次, 划过链接不会反复下载
  it('同一页面的 chunk 只预取一次', () => {
    const loader = vi.fn(() => Promise.resolve({}))
    router.addRoute({ name: 'PrefetchProbe', path: '/__prefetch-probe', component: loader })
    try {
      prefetchRoute('/__prefetch-probe')
      prefetchRoute('/__prefetch-probe')
      expect(loader).toHaveBeenCalledTimes(1)
    }
    finally {
      router.removeRoute('PrefetchProbe')
    }
  })

  // 省流量 / 2G 网络下不为了「可能点到的下一页」提前下载
  it('省流量模式下不预取', () => {
    const loader = vi.fn(() => Promise.resolve({}))
    router.addRoute({ name: 'PrefetchSaver', path: '/__prefetch-saver', component: loader })
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } })
    try {
      prefetchRoute('/__prefetch-saver')
      expect(loader).not.toHaveBeenCalled()
    }
    finally {
      delete navigator.connection
      router.removeRoute('PrefetchSaver')
    }
  })

  // 外链、页内锚点、非链接元素都不该触发预取
  it('悬停站内链接时预取, 外链和非链接不处理', () => {
    const loader = vi.fn(() => Promise.resolve({}))
    router.addRoute({ name: 'PrefetchLinkProbe', path: '/__prefetch-link', component: loader })
    const link = document.createElement('a')
    link.setAttribute('href', '/__prefetch-link')
    document.body.append(link)
    try {
      prefetchLink({ target: link })
      expect(loader).toHaveBeenCalledTimes(1)

      prefetchLink({ target: document.createElement('span') })
      const external = document.createElement('a')
      external.setAttribute('href', 'https://example.com/x')
      prefetchLink({ target: external })
      expect(loader).toHaveBeenCalledTimes(1)
    }
    finally {
      link.remove()
      router.removeRoute('PrefetchLinkProbe')
    }
  })
})

// 静态站没有账号: 个人中心 / 通知 / 重置密码打开只会一直报错, 直接回首页;
// 只存在本地的稍后读照常可用
describe('静态站的路由', () => {
  const resolve = path => router.resolve(path)
  const staticCaps = { auth: false }

  it.each(['/user', '/my/comments', '/my/likes', '/notifications', '/reset-password'])('%s 回首页', (path) => {
    expect(backendOnlyRedirect(resolve(path), staticCaps)).toEqual({ path: '/', replace: true })
  })

  it('稍后读和普通页面不受影响', () => {
    expect(backendOnlyRedirect(resolve('/later'), staticCaps)).toBeUndefined()
    expect(backendOnlyRedirect(resolve('/article/1'), staticCaps)).toBeUndefined()
  })

  it('动态站不拦', () => {
    expect(backendOnlyRedirect(resolve('/user'), { auth: true })).toBeUndefined()
  })
})

// 静态站部署在子路径 (/blog/static/) 时, history 路由的基路径必须跟 --base 一致,
// 否则地址里的 /blog/static 会被当成业务路径, 一条路由都匹配不到
describe('路由模式', () => {
  it('history 路由使用构建的 BASE_URL', () => {
    const history = createHistory({ BASE_URL: '/blog/static/' })
    expect(history.base).toBe('/blog/static')
  })

  it('演示站仍是 hash 路由', () => {
    const history = createHistory({ VITE_USE_HASH_ROUTER: 'true', BASE_URL: '/blog/' })
    expect(history.base).toBe('/#')
  })
})
