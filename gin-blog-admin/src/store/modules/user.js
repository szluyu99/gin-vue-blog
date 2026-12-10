import { defineStore } from 'pinia'
import api from '@/api'
import { useAuthStore } from '@/store'
import { avatarUrl } from '@/utils'
import { sessionEpoch } from '@/utils/session'

// 用户全局变量
export const useUserStore = defineStore('user', {
  state: () => ({
    userInfo: {
      id: null,
      nickname: '',
      avatar: '',
      intro: '',
      website: '',
      // roles: [], // TODO: 后端返回 roles
    },
  }),
  getters: {
    userId: state => state.userInfo.id,
    nickname: state => state.userInfo.nickname,
    intro: state => state.userInfo.intro,
    website: state => state.userInfo.website,
    // 顶栏和首页头像只有 32~64px, 本地头像走缩略图; GIF 由 avatarUrl 保留原图
    avatar: state => avatarUrl(state.userInfo.avatar, 160),
    // roles: state => state.userInfo.roles,
  },
  actions: {
    async getUserInfo() {
      const epoch = sessionEpoch.value
      try {
        const resp = await api.getUserInfo()
        // 请求在途时退出 / 换账号: 晚到的资料不能写进当前会话。
        // 否则新账号的昵称、头像会被旧账号覆盖, isSelf 也会判断错人,
        // 管理页里可能把新账号自己禁用 / 强制下线
        if (epoch !== sessionEpoch.value || !useAuthStore().loggedIn) {
          return Promise.resolve(null)
        }
        this.userInfo = resp.data
        return Promise.resolve(resp.data)
      }
      catch (err) {
        return Promise.reject(err)
      }
    },
  },
})
