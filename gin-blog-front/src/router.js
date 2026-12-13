import NProgress from 'nprogress'
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'

import { capabilities } from '@/data/capabilities'
import { reloadOnChunkError } from '@/utils/chunk-reload'
import { setPageMeta } from '@/utils/meta'
import { shouldSkipPrefetch } from '@/utils/network'
import './styles/nprogress.css'

const basicRoutes = [
  {
    name: 'Home',
    path: '/',
    component: () => import('@/views/home/index.vue'),
  },
  {
    // id 只接受正整数: /article/hello 不落到详情页, 直接走 404,
    // 否则后端返回参数错误, 页面只会显示「重新加载」, 重试永远失败;
    // 0 查不到文章, 01 又会被后端当成 1, 等于同一篇文章有多个地址
    name: 'Article',
    path: '/article/:id([1-9]\\d*)',
    component: () => import('@/views/article/detail/index.vue'),
  },
  {
    name: 'Search',
    path: '/search',
    component: () => import('@/views/search/index.vue'),
    meta: {
      title: '搜索',
      description: '搜索站内的文章与内容',
      robots: 'noindex,follow',
      // 没有横幅, 导航栏直接压在浅色内容上, 用不透明的固定样式
      plainNav: true,
    },
  },
  {
    name: 'Archive',
    path: '/archives',
    component: () => import('@/views/discover/archive/index.vue'),
    meta: {
      title: '归档',
      description: '按时间线浏览全部文章',
    },
  },
  {
    name: 'Category',
    path: '/categories',
    component: () => import('@/views/discover/category/index.vue'),
    meta: {
      title: '分类',
      description: '按分类浏览文章',
    },
  },
  {
    name: 'CategoryArticles',
    // 只接受正整数: /categories/abc 后端绑定失败会一直停在「重新加载」,
    // 0 和 01 又会被后端当成「不过滤 / 1」, 与页面上的「分类不存在」自相矛盾
    path: '/categories/:categoryId([1-9]\\d*)',
    component: () => import('@/views/article/list/index.vue'),
    meta: {
      title: '分类',
      description: '浏览该分类下的文章',
    },
  },
  {
    name: 'Tag',
    path: '/tags',
    component: () => import('@/views/discover/tag/index.vue'),
    meta: {
      title: '标签',
      description: '按标签浏览文章',
    },
  },
  {
    name: 'TagArticles',
    // 同分类: 只接受正整数, 非法编号直接走 404
    path: '/tags/:tagId([1-9]\\d*)',
    component: () => import('@/views/article/list/index.vue'),
    meta: {
      title: '标签',
      description: '浏览该标签下的文章',
    },
  },
  {
    name: 'Series',
    // 专栏名放在 query 里: 名字可能有斜杠等不适合进路径的字符
    path: '/series',
    component: () => import('@/views/discover/series/index.vue'),
    meta: {
      title: '专栏',
      description: '按专栏顺序阅读系列文章',
    },
  },
  {
    name: 'Talk',
    path: '/talks',
    component: () => import('@/views/entertainment/talking/index.vue'),
    meta: {
      title: '说说',
      description: '零散的说说与日常记录',
    },
  },
  {
    // 说说详情单独一页: 评论组件按 route.params.id 取 topic_id, 沿用文章那套
    // 同样只接受正整数, 0 / 01 不能落到详情页
    name: 'TalkDetail',
    path: '/talk/:id([1-9]\\d*)',
    component: () => import('@/views/entertainment/talking/detail.vue'),
    meta: {
      title: '说说',
      description: '说说详情',
    },
  },
  {
    name: 'Album',
    path: '/albums',
    component: () => import('@/views/entertainment/album/index.vue'),
    meta: {
      title: '相册',
      description: '相册里收着博主挑出来的照片',
      // 照片页不进 sitemap, 也不需要被搜索引擎收录: 同一张图在文章里已经出现过
      robots: 'noindex',
    },
  },
  {
    name: 'Link',
    path: '/links',
    component: () => import('@/views/link/index.vue'),
    meta: {
      title: '友情链接',
      description: '友情链接与友链申请',
    },
  },
  {
    name: 'About',
    path: '/about',
    component: () => import('@/views/about/index.vue'),
    meta: {
      title: '关于我',
      description: '关于本站与作者',
    },
  },
  {
    name: 'MessageBoard',
    path: '/message',
    component: () => import('@/views/message/index.vue'),
    meta: {
      title: '留言',
      description: '留言板，欢迎在这里留下想说的话',
    },
  },
  {
    name: 'User',
    path: '/user',
    component: () => import('@/views/user/index.vue'),
    meta: {
      // 依赖后端账号, 静态站上直接回首页
      requiresBackend: true,
      title: '个人中心',
      robots: 'noindex',
    },
  },
  {
    name: 'MyComments',
    path: '/my/comments',
    component: () => import('@/views/user/Comments.vue'),
    meta: {
      // 依赖后端账号, 静态站上直接回首页
      requiresBackend: true,
      title: '我的评论',
      description: '我发表过的文章评论与回复',
      robots: 'noindex',
    },
  },
  {
    name: 'MyLikes',
    path: '/my/likes',
    component: () => import('@/views/user/Likes.vue'),
    meta: {
      // 依赖后端账号, 静态站上直接回首页
      requiresBackend: true,
      title: '我赞过的',
      description: '我点过赞的文章',
      robots: 'noindex',
    },
  },
  {
    // 只存在当前浏览器, 不要求登录; 静态部署也能直接用
    name: 'ReadLater',
    path: '/later',
    component: () => import('@/views/user/Later.vue'),
    meta: {
      title: '稍后读',
      description: '保存在当前浏览器的待读文章',
      robots: 'noindex',
    },
  },
  {
    name: 'Notification',
    path: '/notifications',
    component: () => import('@/views/notification/index.vue'),
    meta: {
      // 依赖后端账号, 静态站上直接回首页
      requiresBackend: true,
      title: '站内通知',
      robots: 'noindex',
    },
  },
  {
    // 邮件里的重置链接: /reset-password?code=xxx
    name: 'ResetPassword',
    path: '/reset-password',
    component: () => import('@/views/user/ResetPassword.vue'),
    meta: {
      // 依赖后端账号, 静态站上直接回首页
      requiresBackend: true,
      title: '重置密码',
      robots: 'noindex',
      plainNav: true,
    },
  },
  {
    name: '404',
    path: '/404',
    component: () => import('@/views/error-page/404.vue'),
    meta: {
      title: '页面不存在',
      robots: 'noindex',
    },
  },
  // 无匹配路由跳转 404
  {
    name: 'NotFound',
    path: '/:pathMatch(.*)*',
    redirect: '/404',
    isHidden: true,
  },
]

// 浏览器后退 / 前进时恢复到离开时的位置。列表页数据是异步加载的:
// 页面刚切换过来时往往还是骨架屏, 高度不够, 直接返回 savedPosition 会被
// 浏览器夹到页面底部; 这里等页面长到足够高再滚 (最多 400ms, 正常网络下
// 第一次检查就命中)。
function restorePosition(position) {
  const top = Math.max(position.top ?? 0, 0)
  return new Promise((resolve) => {
    const deadline = Date.now() + 400
    function check() {
      const canReach = document.documentElement.scrollHeight - window.innerHeight >= top - 1
      if (canReach || Date.now() > deadline) {
        resolve({ left: position.left ?? 0, top })
        return
      }
      setTimeout(check, 16)
    }
    setTimeout(check, 16)
  })
}

/**
 * 路由模式: 演示站托管在 GitHub Pages, 直接访问子路径没有回退, 走 hash 路由;
 * 静态站由导出脚本为每条路由生成 index.html, 用 history 路由, 地址可被搜索引擎收录。
 * history 的基路径必须跟构建的 --base 一致 (import.meta.env.BASE_URL),
 * 否则部署到 /blog/static/ 之后路由一条都匹配不到
 * @param {Record<string, string | undefined>} env
 */
export function createHistory(env = import.meta.env) {
  return env.VITE_USE_HASH_ROUTER === 'true'
    ? createWebHashHistory()
    : createWebHistory(env.BASE_URL || '/')
}

export const router = createRouter({
  history: createHistory(),
  routes: basicRoutes,
  // 带 ?comment= 的跳转是站内通知定位到某条评论, 位置交给评论组件自己滚 ——
  // 这里再返回 top: 0 会把它刚滚到的位置拉回顶部(同一篇文章内点通知时尤其明显)。
  // 只有「同一路径」才交给评论组件: 从别的页面点通知过来时评论可能找不到
  // (已删除 / 未审核 / 超出定位页数), 不重置滚动会停在中途, 标题和导航都在屏幕外
  scrollBehavior: (to, from, savedPosition) => {
    // 同一篇文章内点通知定位评论: 位置交给评论组件自己滚
    if (to.query.comment && to.path === from.path) {
      return false
    }
    // 后退 / 前进: 尽量回到离开时的位置, 而不是永远回到顶部
    if (savedPosition) {
      return restorePosition(savedPosition)
    }
    return { left: 0, top: 0 }
  },
})

/*
悬停 / 聚焦站内链接时预取目标页面的代码

路由组件都按需加载, 点进去才开始下载 chunk, 弱网下要多等一次往返。桌面端鼠标
划过链接时就提前下载:

- 按路由记录里的懒加载函数去重, 同一页面只加载一次
- 预取失败只是从去重表里移除, 不影响真正的跳转(那边有自己的 chunk 错误兜底)
- 外链、页内锚点、非站内地址都不处理
*/
const prefetchedComponents = new Set()

export function prefetchRoute(path) {
  // 省流量 / 2G 下不为了「可能点到的下一页」提前下载
  if (shouldSkipPrefetch()) {
    return
  }
  let resolved
  try {
    resolved = router.resolve(path)
  }
  catch {
    return
  }
  for (const record of resolved.matched) {
    for (const component of Object.values(record.components ?? {})) {
      if (typeof component !== 'function' || prefetchedComponents.has(component)) {
        continue
      }
      prefetchedComponents.add(component)
      Promise.resolve(component()).catch(() => {
        prefetchedComponents.delete(component)
      })
    }
  }
}

export function prefetchLink(event) {
  const target = event.target
  const anchor = target instanceof Element ? target.closest('a[href]') : null
  if (!anchor) {
    return
  }
  let href = anchor.getAttribute('href')
  if (!href || href.startsWith('//')) {
    return
  }
  // hash 路由模式下 RouterLink 渲染成 #/path
  if (href.startsWith('#/')) {
    href = href.slice(1)
  }
  if (!href.startsWith('/')) {
    return
  }
  prefetchRoute(href)
}

/**
 * 路由切换后更新分享元信息
 *
 * 同一路径只改 query(列表翻页、换搜索词)时, 页面自己维护的标题更具体,
 * 例如「分类 - 后端」「搜索：并发」; 这里再按路由 meta 重置会把它们盖回通用标题。
 * 首次进入(from 没有 name)仍要设置, 否则首页会留着 index.html 里的默认标题。
 */
export function applyRouteMeta(to, from) {
  const samePage = to.path === from.path && from.name !== undefined
  if (samePage) {
    return
  }
  // 同时清掉上一页的 description / og 标签, 详情页拿到数据后会再补全
  setPageMeta({
    title: `${to.meta?.title ?? import.meta.env.VITE_APP_TITLE}`,
    description: to.meta?.description,
    // 个人中心 / 通知 / 重置密码这类页面不该被搜索引擎收录
    robots: to.meta?.robots,
  })
}

router.afterEach((to, from) => {
  applyRouteMeta(to, from)
  NProgress.done()
})

NProgress.configure({ showSpinner: false })

/**
 * 静态站没有账号体系: 个人中心、通知这类页面打开也只会一直报错, 直接回首页
 * @param {import('vue-router').RouteLocationNormalized} to
 * @param {{ auth: boolean }} caps
 */
export function backendOnlyRedirect(to, caps = capabilities) {
  return to.meta?.requiresBackend && !caps.auth ? { path: '/', replace: true } : undefined
}

router.beforeEach(to => backendOnlyRedirect(to))

// 路由组件是懒加载的, 进度条要跟着导航结束(afterEach / onError)收尾。
// 以前是 start() 之后固定 setTimeout 300ms 就 done(), 网速慢时进度条早走完了 chunk 还在下载
router.beforeEach(() => {
  // vue-router 5.6 起 next() 已废弃, 直接返回即可
  NProgress.start()
})

router.onError((err) => {
  NProgress.done()
  // 发版后旧标签页里的 chunk 已经不存在, 刷新一次拿新的 index.html
  reloadOnChunkError(err)
})
