import { defineStore } from 'pinia'
import api from '@/api'
import { asyncRoutes, basicRoutes, vueModules } from '@/router/routes'
import { safeLocalStorage } from '@/utils/safe-storage'
import { sessionEpoch } from '@/utils/session'

// 布局按需加载: 登录页不需要侧栏 / 顶栏。静态 import 会把整个 layout 及
// 它带的 naive-ui 组件塞进入口 chunk, 也让路由里的动态导入失效
const Layout = () => import('@/layout/index.vue')

export const usePermissionStore = defineStore('permission', {
  persist: {
    key: 'gvb_admin_permission',
    // 站点数据被禁用时默认的 window.localStorage 一取就抛, 整站白屏
    storage: safeLocalStorage,
  },
  state: () => ({
    accessRoutes: [], // 可访问的路由
  }),
  getters: {
    // 最终可访问路由 = 基础路由 + 可访问的路由
    routes: state => basicRoutes.concat(state.accessRoutes),
    // 过滤掉 hidden 的路由作为左侧菜单显示
    menus: state => state.routes.filter(route => route.name && !route.isHidden),
  },
  actions: {
    // ! 后端生成路由: 后端返回的就是最终路由, 处理成前端格式
    async generateRoutesBack() {
      const epoch = sessionEpoch.value
      const resp = await api.getUserMenus() // 调用接口获取后端传来的路由
      // 退出 / 换账号后才回来的菜单不能写进新会话, 否则新账号会先看到
      // 上一个账号的菜单
      if (epoch !== sessionEpoch.value) {
        return []
      }
      this.accessRoutes = buildRoutes(resp.data) // 处理成前端路由格式
      return this.accessRoutes
    },
    // ! 前端控制路由权限: 根据角色过滤路由
    generateRoutesFront(role = []) {
      this.accessRoutes = filterAsyncRoutes(asyncRoutes, role)
      return this.accessRoutes
    },
    resetPermission() {
      this.$reset()
    },
  },
})

// ! 前端路由相关函数
/**
 * 前端过滤出有权限访问的路由
 */
function filterAsyncRoutes(routes = [], role) {
  const result = []
  routes.forEach((route) => {
    if (hasPermission(route, role)) {
      const curRoute = { ...route, children: [] }
      if (route.children?.length) {
        curRoute.children = filterAsyncRoutes(route.children, role)
      }
      else {
        Reflect.deleteProperty(curRoute, 'children')
      }
      result.push(curRoute)
    }
  })
  return result
}

/**
 * 前端判断用户角色是否有权限访问路由
 */
function hasPermission(route, role) {
  // 如果该路由不需要权限直接返回 true
  if (!route.meta?.requireAuth) {
    return true
  }
  // 路由需要的角色
  const routeRole = route.meta?.role ?? []
  // 登录用户没有角色 或者 路由没有设置角色判断, 为没有权限
  if (!role.length || !routeRole.length) {
    return false
  }
  // 路由指定的角色包含任一登录用户角色则判定有权限
  return role.some(item => routeRole.includes(item))
}

// ! 后端路由相关函数
// 根据后端传来数据构建出前端路由
function buildRoutes(routes = []) {
  const result = []

  for (const e of routes) {
    if (e.is_catalogue) {
      result.push({
        // 父路由名称不能和子路由相同, 否则 vue-router 会抛出错误
        name: `${e.name}-catalogue`,
        path: '/', // *
        component: Layout,
        isHidden: e.is_hidden,
        isCatalogue: true,
        redirect: e.redirect,
        meta: {
          order: e.order_num,
        },
        children: [{
          name: e.name,
          path: e.path,
          component: e.component === 'Layout'
            ? vueModules[`/src/views${e.path}/index.vue`]
            : vueModules[`/src/views${e.component}/index.vue`],
          meta: {
            title: e.name,
            icon: e.icon,
            keepAlive: e.keep_alive,
            order: 0,
          },
        }],
      })
    }
    else {
      result.push({
        name: `${e.name}Parent`,
        path: e.path,
        component: Layout,
        isHidden: e.is_hidden,
        redirect: e.redirect,
        meta: {
          title: e.name,
          icon: e.icon,
          keepAlive: e.keep_alive,
          order: e.order_num,
        },
        children: e.children?.map(ee => ({
          name: ee.name,
          path: ee.path,
          component: vueModules[`/src/views${ee.component}/index.vue`],
          isHidden: ee.is_hidden,
          meta: {
            title: ee.name,
            icon: ee.icon,
            order: ee.order_num,
            keepAlive: ee.keep_alive,
          },
        })),
      })
    }
  }

  return result
}
