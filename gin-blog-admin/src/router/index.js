import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'

import { useAuthStore, usePermissionStore, useUserStore } from '@/store'
import { reloadOnChunkError } from '@/utils/chunk-reload'
import { sessionEpoch } from '@/utils/session'
import { setupRouterGuard } from './guard'

import { basicRoutes } from './routes'

export const router = createRouter({
  // 静态托管（如 GitHub Pages）下直接访问子路径会 404, 故 mock 构建走 hash 路由
  history: import.meta.env.VITE_USE_HASH_ROUTER === 'true'
    ? createWebHashHistory()
    : createWebHistory(import.meta.env.VITE_PUBLIC_PATH), // '/admin'
  routes: basicRoutes,
  scrollBehavior: () => ({ left: 0, top: 0 }),
})

// 发版后旧标签页里的 chunk 已经不存在, 点菜单会报动态导入失败, 刷新一次拿新的
router.onError(reloadOnChunkError)

/**
 * 初始化路由
 */
export async function setupRouter(app) {
  const ready = await addDynamicRoutes()
  if (!ready) {
    // 刷新时带着「已登录」标记, 但拉资料 / 菜单失败: 不能带着没有动态路由的
    // 状态进应用, 那样每个菜单都是 404, 守卫还会把 /login 又弹回首页。
    // 清掉登录标记, 交给守卫送去登录页重新来一次
    const authStore = useAuthStore()
    if (authStore.loggedIn) {
      authStore.resetLoginState()
    }
  }
  setupRouterGuard(router)
  app.use(router)
}

/**
 * ! 添加动态路由: 根据配置由前端或后端生成路由
 * 返回是否添加成功: 调用方据此决定登录流程 / 启动流程能不能继续
 */
export async function addDynamicRoutes() {
  const authStore = useAuthStore()

  if (!authStore.loggedIn) {
    authStore.toLogin()
    return false
  }

  // 已登录: 凭据由浏览器随请求自动带上(HttpOnly cookie)
  try {
    const userStore = useUserStore()
    const permissionStore = usePermissionStore()
    const epoch = sessionEpoch.value

    // userId 不存在, 则调用接口获取用户信息
    if (!userStore.userId) {
      await userStore.getUserInfo()
    }

    // 根据环境变量中的值决定前端生成路由还是后端路由
    const accessRoutes = JSON.parse(import.meta.env.VITE_BACK_ROUTER)
      ? await permissionStore.generateRoutesBack()
      : permissionStore.generateRoutesFront(['admin'])

    // 拉资料 / 菜单期间退出或换了账号: 旧会话的路由不能加进新会话
    if (epoch !== sessionEpoch.value || !authStore.loggedIn) {
      return false
    }

    // 检查重复路由名称并添加路由
    const addedNames = new Set()

    const addRoute = (route) => {
      let routeName = route.name

      // 处理重复的路由名称
      if (addedNames.has(routeName) || router.hasRoute(routeName)) {
        routeName = `${routeName}-${Date.now()}`
        route.name = routeName
      }

      addedNames.add(routeName)

      try {
        router.addRoute(route)
      }
      catch (e) {
        console.warn(`添加路由 ${routeName} 失败:`, e.message)
      }
    }

    // 添加路由
    accessRoutes.forEach(addRoute)
    return true
  }
  catch (err) {
    console.error('addDynamicRoutes Error: ', err)
    return false
  }
}

/**
 * 重置路由
 */
export async function resetRouter() {
  router.getRoutes().forEach((route) => {
    const name = route.name
    if (!basicRoutes.some(e => e.name === name) && router.hasRoute(name)) {
      router.removeRoute(name)
    }
  })
}
