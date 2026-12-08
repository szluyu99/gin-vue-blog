import { defineStore } from 'pinia'
import api from '@/api'
import { useUserStore } from '@/store/user'
import { latestOnly } from '@/utils/latest'

/*
站内通知

单独一个 store 而不是塞进 user: 未读数需要在头部铃铛、移动端侧边栏等多处共享,
而且退出登录时要连同列表一起清空(user.$reset() 只管用户自己的字段)。

不做轮询: 博客的通知量很低, 打开下拉时拉一次、发完评论刷新一次就够了,
挂一个 setInterval 反而是每个访客每分钟给后端加一次请求。
*/
// 同一批 id 的标记请求还没回来时, 再点不重复发: 页面上「全部标为已读」
// 和头部下拉都会走到这里, 以前连点会发出多条一样的请求
const readingKeys = new Set()
// 下拉同时绑了 mouseenter 和 focus, 又可能和重试一起发;
// 只认最新一次列表请求, 旧响应(尤其是旧的失败)不能盖掉新结果
const latestList = latestOnly()

// 登录代际: 退出 / 换账号时自增。通知接口都要带登录态, 退出后晚到的
// 响应不能再写回状态; 退出后再发请求还会被拦截器当成"未登录"弹登录框,
// 刚点完退出登录又被弹一次登录框
let authEpoch = 0

function loggedIn() {
  return useUserStore().loggedIn
}

export const useNotificationStore = defineStore('notification', {
  state: () => ({
    unreadCount: 0,
    list: [],
    total: 0,
    loading: false,
    // 列表加载失败: 下拉不能再显示成「还没有通知」, 要给出重试
    listError: false,
    // 「全部标为已读」是否在请求中, 给按钮做禁用/文案用
    reading: false,
  }),
  actions: {
    reset() {
      // 退出 / 换账号: 作废在途的列表请求, 并让未读数 / 标记请求回来时丢弃结果
      authEpoch += 1
      latestList()
      this.$reset()
    },
    async fetchUnreadCount() {
      // 没登录就不发: 拦截器会把这种请求当成"未登录"并弹出登录框
      if (!loggedIn()) {
        return
      }
      const epoch = authEpoch
      try {
        // 后台同步未读数: 失败时页面还有上一次的数字, 不该再弹一条错误提示
        const resp = await api.getUnreadNotificationCount({ silent: true })
        if (epoch !== authEpoch || !loggedIn()) {
          return
        }
        // 后端直接返回数字, 失败时不要把 unreadCount 变成 undefined
        this.unreadCount = Number(resp.data) || 0
      }
      catch (err) {
        console.error(err)
      }
    },
    async fetchList(pageSize = 10) {
      const isLatest = latestList()
      const epoch = authEpoch
      this.loading = true
      this.listError = false
      try {
        // 下拉里有自己的失败提示和重试, 不再叠加全局 toast
        const resp = await api.getNotifications({ page_num: 1, page_size: pageSize }, { silent: true })
        if (!isLatest() || epoch !== authEpoch) {
          return
        }
        this.list = resp.data?.page_data ?? []
        this.total = resp.data?.total ?? 0
      }
      catch (err) {
        console.error(err)
        if (!isLatest() || epoch !== authEpoch) {
          return
        }
        // 失败不能留下上一次的列表 + 显示成正常状态: 下拉里给出明确的失败提示
        this.list = []
        this.total = 0
        this.listError = true
      }
      finally {
        if (isLatest()) {
          this.loading = false
        }
      }
    },
    // ids 为空表示全部已读, 与后端一致
    // 返回是否真的成功: 页面据此决定要不要把本地条目置为已读, 失败不能假装已读
    async read(ids = []) {
      const key = ids.length ? [...ids].sort((a, b) => a - b).join(',') : 'all'
      if (readingKeys.has(key)) {
        return false
      }
      readingKeys.add(key)
      if (key === 'all') {
        this.reading = true
      }
      const epoch = authEpoch
      try {
        await api.readNotifications(ids)
        // 标记请求回来前退出了登录: 列表已经清空, 不能再往上写, 也不能再发未读数请求
        if (epoch !== authEpoch || !loggedIn()) {
          return false
        }
        for (const item of this.list) {
          if (!ids.length || ids.includes(item.id)) {
            item.is_read = true
          }
        }
        // 未读数从后端重新取, 而不是本地减: 别的标签页也可能已经读过了
        await this.fetchUnreadCount()
        return true
      }
      catch (err) {
        console.error(err)
        return false
      }
      finally {
        readingKeys.delete(key)
        if (key === 'all') {
          this.reading = false
        }
      }
    },
  },
})
