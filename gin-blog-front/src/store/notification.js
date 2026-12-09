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
// 和头部下拉都会走到这里, 以前连点会发出多条一样的请求。
// 存 Promise 而不是布尔: 两处同时点时要等的是同一次请求的结果,
// 后到的那个直接拿到 false 会被当成「标记失败」, 页面就不置已读了。
// 同时记下发起时的登录代际: 退出 / 重新登录后, 旧请求不能再把新会话的
// 同 key 调用当成「还在途」而直接复用 (它最终会被代际校验丢弃, 界面却没反应)
const readingKeys = new Map()
// 下拉同时绑了 mouseenter 和 focus, 又可能和重试一起发;
// 只认最新一次列表请求, 旧响应(尤其是旧的失败)不能盖掉新结果
const latestList = latestOnly()
// 未读数也一样: 连点「全部已读」和打开下拉会连着刷新, 旧的数字晚回来
// 不能把新数字盖掉
const latestUnread = latestOnly()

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
    // 「全部已读」成功过几次: 头部下拉和通知页各有一份列表, 页面上自己那份
    // 订阅这个值同步已读状态, 不用重拉整页
    readAllVersion: 0,
  }),
  actions: {
    reset() {
      // 退出 / 换账号: 作废在途的列表请求, 并让未读数 / 标记请求回来时丢弃结果
      const next = authEpoch + 1
      latestList()
      latestUnread()
      readingKeys.clear()
      this.$reset()
      authEpoch = next
    },
    async fetchUnreadCount() {
      // 没登录就不发: 拦截器会把这种请求当成"未登录"并弹出登录框
      if (!loggedIn()) {
        return false
      }
      const isLatest = latestUnread()
      const epoch = authEpoch
      try {
        // 后台同步未读数: 失败时页面还有上一次的数字, 不该再弹一条错误提示
        const resp = await api.getUnreadNotificationCount({ silent: true })
        if (!isLatest() || epoch !== authEpoch || !loggedIn()) {
          return false
        }
        // 后端直接返回数字, 失败时不要把 unreadCount 变成 undefined
        this.unreadCount = Number(resp.data) || 0
        // 调用方据此判断首屏是否真的拉到过: 失败 / 被作废的需要在登录后补拉
        return true
      }
      catch (err) {
        console.error(err)
        return false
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
    read(ids = []) {
      const key = ids.length ? [...ids].sort((a, b) => a - b).join(',') : 'all'
      // 同一批还在途: 复用这次请求的 Promise, 两个入口等到的是同一个结果。
      // 只复用同一登录代际的请求: 退出 / 换账号后旧请求的结果会被丢弃,
      // 新会话必须重新发一次
      const inflight = readingKeys.get(key)
      if (inflight && inflight.epoch === authEpoch) {
        return inflight.task
      }
      const entry = { epoch: authEpoch, task: null }
      entry.task = this.applyRead(ids, key, entry)
      readingKeys.set(key, entry)
      return entry.task
    },
    async applyRead(ids, key, entry) {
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
        // 要先按「标记前」的状态数, 再置位, 否则 seen 里的都已经变成已读了
        // 列表里见过且原本未读的才算, 列表里没有的 id (通知页翻到第 N 页)
        // 默认按未读处理: 调用方只会标记未读条目
        const known = ids.length ? this.list.filter(e => ids.includes(e.id) && !e.is_read).length : 0
        const unseen = ids.filter(id => !this.list.some(e => e.id === id)).length
        for (const item of this.list) {
          if (!ids.length || ids.includes(item.id)) {
            item.is_read = true
          }
        }
        if (!ids.length) {
          // 先本地归零再回后端校准: 校准失败时红点和「全部已读」按钮
          // 也要立刻消失, 不能停在上一次的数字
          this.unreadCount = 0
          this.readAllVersion += 1
        }
        else {
          this.unreadCount = Math.max(0, this.unreadCount - known - unseen)
        }
        // 未读数从后端重新取, 而不是只靠本地算: 别的标签页也可能已经读过了
        await this.fetchUnreadCount()
        return true
      }
      catch (err) {
        console.error(err)
        return false
      }
      finally {
        // 只清理自己这一条: reset / 新一轮请求可能已经放了新的 entry 在同 key 下
        if (readingKeys.get(key) === entry) {
          readingKeys.delete(key)
        }
        if (key === 'all') {
          this.reading = false
        }
      }
    },
  },
})
