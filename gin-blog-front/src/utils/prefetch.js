/*
悬停 / 聚焦站内链接时预取目标路由的代码块

导航本身仍然由点击触发: 这里只把路由懒加载的组件 chunk 提前取回来,
真正跳转时基本不用等网络。mouseover 用事件委托, 不给每个 RouterLink
挂监听; 只处理同源 http(s) 链接, 外链、下载和 in-page 锚点不碰。
重复悬停靠 WeakSet 去重, 预取失败也不影响正常点击 (点击时路由会再加载)。
*/
export function installPrefetch(router) {
  // 同一份 loader 只调用一次; 模块系统本身也会缓存动态 import
  const started = new WeakSet()

  function warm(record) {
    for (const matched of record?.matched ?? []) {
      const loader = matched.components?.default
      if (typeof loader !== 'function' || started.has(loader)) {
        continue
      }
      started.add(loader)
      // 预取失败静默: 用户点击时路由会重新加载并正常报错
      Promise.resolve(loader()).catch(() => {})
    }
  }

  function resolveTarget(event) {
    // 用户开了省流量模式: 不为一次悬停多下一份代码
    if (navigator.connection?.saveData) {
      return null
    }
    const target = event.target instanceof Element ? event.target : null
    const link = target?.closest?.('a[href]')
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) {
      return null
    }
    let url = null
    try {
      url = new URL(link.href, window.location.href)
    }
    catch {
      return null
    }
    if (!/^https?:$/.test(url.protocol) || url.origin !== window.location.origin) {
      return null
    }
    // hash 路由的站内链接是 "#/article/1": 交给 router 解析真正的路由
    const href = link.getAttribute('href') ?? ''
    if (href.startsWith('#')) {
      const path = href.slice(1)
      return path.startsWith('/') ? path : null
    }
    // 纯 in-page 锚点 (#小节) 不触发预取
    if (url.hash && url.pathname === window.location.pathname && url.search === window.location.search) {
      return null
    }
    return `${url.pathname}${url.search}${url.hash}`
  }

  function onPointer(event) {
    const to = resolveTarget(event)
    if (to) {
      warm(router.resolve(to))
    }
  }

  document.addEventListener('pointerover', onPointer, { passive: true })
  document.addEventListener('focusin', onPointer, { passive: true })
  return () => {
    document.removeEventListener('pointerover', onPointer)
    document.removeEventListener('focusin', onPointer)
  }
}
