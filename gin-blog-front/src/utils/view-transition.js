import { nextTick } from 'vue'

import { prefersReducedMotion } from '@/utils/motion'

/*
页面切换转场: 用 View Transitions API 给路由切换做一次淡入。

只包装 router.push / replace, 而且只对「路径真的变了」的导航生效:
翻页、筛选、搜索参数这些同页 query 变化不做转场, 否则每点一下都在闪。
浏览器不支持、用户关掉特效、开启减少动效时都直接走原来的导航。
*/

function targetPath(to) {
  if (typeof to === 'string') {
    return to.split(/[?#]/)[0]
  }
  if (typeof to?.path === 'string') {
    return to.path.split(/[?#]/)[0]
  }
  return ''
}

export function installViewTransitions(router) {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function') {
    return false
  }

  for (const name of ['push', 'replace']) {
    const original = router[name].bind(router)
    router[name] = (to, ...rest) => {
      const path = targetPath(to)
      const current = router.currentRoute?.value?.path ?? ''
      const skip = document.documentElement.dataset.effects === 'off'
        || prefersReducedMotion()
        || !path
        || path === current
      if (skip) {
        return original(to, ...rest)
      }

      let result
      const transition = document.startViewTransition(async () => {
        result = await original(to, ...rest)
        // 等这次路由对应的渲染提交完再让浏览器拍「新页面」快照
        await nextTick()
      })
      // 保持 await router.push(...) 的语义: 导航完成(或失败)后再往下走
      return transition.updateCallbackDone.then(() => result)
    }
  }

  return true
}
