import { defineStore } from 'pinia'
import api from '@/api'
import { safeStorage } from '@/utils/safe-storage'

// 默认头像: 原来是 bing 的一张外链图, 换成本仓库 images/ 下的图片
const DEFAULT_AVATAR = 'https://raw.githubusercontent.com/szluyu99/gin-vue-blog/main/images/config/user_avatar.webp'

// 退出中: 头和移动端侧边栏都能触发, 连点以前会发两次 logout,
// 第二次还会在已经清空登录态之后再弹一次提示
let loggingOut = false

// persistedstate 没配 storage 时会在创建 store 时直接取 window.localStorage
// (`p.storage ?? options.storage ?? window.localStorage`), 这个取值不在插件的
// try/catch 里。浏览器禁用站点数据时 getter 抛 SecurityError, App.vue setup 里
// 的 useUserStore() 随之抛错, 整站白屏。显式传入容错存储, 读写失败只影响持久化
const persistStorage = {
  getItem: key => safeStorage.getItem(key),
  setItem: (key, value) => safeStorage.setItem(key, value),
  removeItem: key => safeStorage.removeItem(key),
}

export const useUserStore = defineStore('user', {
  persist: {
    key: 'gvb_blog_user',
    // 只持久化"是否登录"这个标记; 真正的凭据在 HttpOnly cookie 里, 脚本读不到
    pick: ['loggedIn', 'lastUsername'],
    storage: persistStorage,
  },
  state: () => ({
    userInfo: {
      id: '',
      nickname: '',
      avatar: DEFAULT_AVATAR,
      website: '',
      intro: '',
      email: '',
      articleLikeSet: [],
      commentLikeSet: [],
    },
    // 是否已登录: 真正的凭据在 HttpOnly cookie 里, 这里只存标记给 UI 用
    loggedIn: false,
    // 上次登录成功的用户名, 只做登录框回填用
    lastUsername: '',
    // 登录代际: 登录 / 退出 / 换账号都自增, 组件在请求前记下来, 响应回来时比较。
    // 不能拿 userId 当会话标识 —— 资料还在加载时它是 '', 登出后也是 '',
    // 延迟响应会被误判成「换了账号」而丢弃, 登出前发出的响应反而会被写回去。
    // 放进 state 才会随 setLoggedIn / reset 触发依赖它的 computed 和模板更新;
    // $reset 会把它清回 0, 所以重置后要恢复到更大的值 (见 resetEpoch)
    authEpoch: 0,
  }),
  getters: {
    userId: state => state.userInfo.id ?? '',
    nickname: state => state.userInfo.nickname ?? '',
    // 用 || 而不是 ??: 头像为空串时也要退回默认图,
    // 否则 convertImgUrl('') 会给出 dummyimage.com 的占位图而不是头像
    avatar: state => state.userInfo.avatar || DEFAULT_AVATAR,
    website: state => state.userInfo.website ?? '',
    intro: state => state.userInfo.intro ?? '',
    email: state => state.userInfo.email ?? '',
    articleLikeSet: state => state.userInfo.articleLikeSet || [],
    commentLikeSet: state => state.userInfo.commentLikeSet || [],
  },
  actions: {
    setLoggedIn() {
      this.loggedIn = true
      this.authEpoch += 1
    },
    // 只在登录成功后记, 所以从没登录成功过的机器上永远是空的
    setLastUsername(username) {
      this.lastUsername = username ?? ''
    },
    resetLoginState() {
      const next = this.authEpoch + 1
      this.keepLastUsername(() => this.$reset())
      // $reset 清回 0 后再恢复: 0 可能正好等于在途请求发出去时的代际
      this.authEpoch = next
    },
    async logout() {
      if (loggingOut) {
        // 重复调用没有真正执行退出: 调用方据此决定是否再弹一次成功提示
        return false
      }
      loggingOut = true
      // 退出开始就让在途的资料请求作废
      const next = this.authEpoch + 1
      this.authEpoch = next
      try {
        // 退出接口失败(断网/后端已经重启)也要清掉本地登录态,
        // 否则页面还显示已登录; cookie 由后端在 logout 接口里清
        try {
          await api.logout()
        }
        catch (err) {
          console.error(err)
        }
        this.keepLastUsername(() => this.$reset())
        // 和 resetLoginState 一样: $reset 清回 0 后要恢复, 否则旧代际会和
        // 重新登录后的新代际撞上, 上一个账号的在途响应反而能写进新账号
        this.authEpoch = next
      }
      finally {
        loggingOut = false
      }
      return true
    },
    // $reset 会把 lastUsername 一起清掉, 但退出登录不该忘记用户名 ——
    // 下次进来还是给他填好, 只是要重新输密码
    keepLastUsername(reset) {
      const last = this.lastUsername
      reset()
      this.lastUsername = last
    },
    // silent: 保存成功后的资料刷新, 失败不该再弹一条错误让用户以为保存失败了
    async getUserInfo({ silent = false } = {}) {
      if (!this.loggedIn) {
        return
      }
      // 退出 / 换账号后回来的响应不能再写 userInfo, 直接当没拿到 (resolve null)
      const epoch = this.authEpoch
      try {
        const resp = await api.getUser({ silent })
        if (epoch !== this.authEpoch || !this.loggedIn) {
          return null
        }
        if (resp.code === 0) {
          const data = resp.data
          this.userInfo = {
            id: data.id,
            nickname: data.nickname,
            // 存原始相对路径, 展示时才 convertImgUrl:
            // 否则个人中心会把带域名的绝对地址当表单初值写回库
            avatar: data.avatar ?? '',
            website: data.website,
            intro: data.intro,
            email: data.email,
            articleLikeSet: data.article_like_set.map(e => +e),
            commentLikeSet: data.comment_like_set.map(e => +e),
          }
          return Promise.resolve(resp.data)
        }
        else {
          return Promise.reject(resp)
        }
      }
      catch (error) {
        if (epoch !== this.authEpoch || !this.loggedIn) {
          return null
        }
        return Promise.reject(error)
      }
    },
    // 注意要写 userInfo 里的数组, 不能写 commentLikeSet / articleLikeSet 这两个 getter:
    // 底层数组为空时 getter 返回的是新建的 [], push 进去的东西会被丢掉
    commentLike(commentId) {
      const set = (this.userInfo.commentLikeSet ??= [])
      set.includes(commentId)
        ? set.splice(set.indexOf(commentId), 1)
        : set.push(commentId)
    },
    articleLike(articleId) {
      const set = (this.userInfo.articleLikeSet ??= [])
      set.includes(articleId)
        ? set.splice(set.indexOf(articleId), 1)
        : set.push(articleId)
    },
  },
})
