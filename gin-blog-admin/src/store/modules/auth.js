import { defineStore } from 'pinia'
import { unref } from 'vue'
import api from '@/api'
import { resetSkipUnsavedGuard, skipUnsavedGuard } from '@/composables/useUnsavedGuard'
import { resetRouter, router } from '@/router'
import { usePermissionStore, useTagStore, useUserStore } from '@/store'
import { safeLocalStorage } from '@/utils/safe-storage'
import { bumpSessionEpoch } from '@/utils/session'

export const useAuthStore = defineStore('auth', {
  persist: {
    key: 'gvb_admin_auth',
    // 凭据在 HttpOnly cookie 里; localStorage 只留一个登录标记给路由守卫用
    pick: ['loggedIn'],
    // 站点数据被禁用时默认的 window.localStorage 一取就抛, 整站白屏
    storage: safeLocalStorage,
  },
  state: () => ({
    loggedIn: false,
  }),
  actions: {
    setLoggedIn() {
      this.loggedIn = true
      // 新会话: 之前发出的请求 (包括上一个账号的) 结果都要作废
      bumpSessionEpoch()
    },
    toLogin() {
      const currentRoute = unref(router.currentRoute)
      return router.replace({
        path: '/login',
        query: currentRoute.query,
      })
    },
    resetLoginState() {
      // 退出 / 被强制下线 / 换账号: 作废所有在途请求的结果
      bumpSessionEpoch()
      useUserStore().$reset()
      usePermissionStore().$reset()
      useTagStore().$reset()
      resetRouter()
      this.$reset()
    },
    /**
     * 主动退出登录
     */
    async logout() {
      // 退出后必须离开当前页面: 编辑页的「有未保存的修改」如果还能取消,
      // 登录态已经清掉, 会停在「已登出但页面还在」的半截状态。
      // 跳登录页期间跳过未保存确认, 跳完再复位
      skipUnsavedGuard()
      try {
        // 退出接口失败也要清掉本地登录态并跳登录页, 否则页面不跳转也没有提示,
        // 用户会以为还登录着; cookie 由后端在 logout 接口里清
        try {
          await api.logout()
        }
        catch (err) {
          console.error(err)
        }
        this.resetLoginState()
        await this.toLogin()
        window.$message.success('您已经退出登录！')
      }
      finally {
        resetSkipUnsavedGuard()
      }
    },
    /**
     * TODO: 被强制退出
     */
    async forceOffline() {
      skipUnsavedGuard()
      try {
        this.resetLoginState()
        await this.toLogin()
      }
      finally {
        resetSkipUnsavedGuard()
      }
      // window.$message.error('您已经被强制下线！')
    },
  },
})

// function toLoginWithQuery() {
//   const currentRoute = unref(router.currentRoute)
//  // 跳转回去时记录 redirect 到 query 上
//   const needRedirect = !currentRoute.meta.requireAuth && !['/404', '/login'].includes(currentRoute.path)
//   router.replace({
//     path: '/login',
//     query: needRedirect ? { ...currentRoute.query, redirect: currentRoute.path } : {},
//   })
// }
