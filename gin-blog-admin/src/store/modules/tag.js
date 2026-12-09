import { defineStore } from 'pinia'
import { nextTick } from 'vue'
import { router } from '@/router'
import { safeSessionStorage } from '@/utils/safe-storage'

// 标签去重看页面路径: /message/comment?tab=not_review 和 /message/comment
// 是同一个页面, 只是筛选不同, 不能各占一个标签
function samePagePath(a = '', b = '') {
  const strip = path => path.split(/[?#]/)[0]
  return strip(a) === strip(b)
}

export const useTagStore = defineStore('tag', {
  persist: {
    key: 'gvb_admin_tag',
    pick: ['tags'],
    storage: safeSessionStorage,
  },
  state: () => ({
    tags: [], // 标签栏的所有标签
    activeTag: '', // 当前激活的标签 path
    reloading: true, // 是否正在刷新
    /**
     * ! keepAlive 路由的 key, 重新赋值可重置 keepAlive
     * key 是 route name
     */
    aliveKeys: {},
  }),
  getters: {
    // 获取当前激活的标签的索引
    activeIndex: state => state.tags.findIndex(tag => tag.path === state.activeTag),
  },
  actions: {
    /**
     * 更新 keepAlive 路由, 让其重新渲染
     * @param {string} name route name
     */
    updateAliveKey(name) {
      this.aliveKeys[name] = (Date.now())
    },
    /**
     * 设置当前激活的标签
     * @param {string} path 标签对应的路由路径
     */
    async setActiveTag(path) {
      await nextTick() // 将回调延迟到下次 DOM 更新循环之后执行
      this.activeTag = path
    },
    /**
     * 设置当前显示的所有标签
     * @param {string[]} tags 数组
     */
    setTags(tags) {
      this.tags = tags
    },
    /**
     * 添加标签 (不添加白名单中 和 已存在的)
     * @param {{ name, path, title, icon }} tag 标签对象
     */
    addTag(tag = {}) {
      // 按页面路径 (忽略 ?query / #hash) 去重: 仪表盘点「待审核评论」进来是
      // /message/comment?tab=not_review, 侧边栏已有 /message/comment,
      // 按完整地址比较会多出一个一模一样的标签。path 仍存完整地址, 点标签
      // 能回到对应的筛选
      const index = this.tags.findIndex(item => samePagePath(item.path, tag.path))
      if (index !== -1) {
        this.tags.splice(index, 1, tag)
      }
      else {
        this.setTags([...this.tags, tag])
      }
      this.setActiveTag(tag.path)
    },
    /**
     * 移除标签 , 如果只有一个标签, 无法移除
     * @param {string} path 标签对应的路由路径
     */
    async removeTag(path) {
      const index = this.tags.findIndex(tag => tag.path === path)
      if (index === -1) {
        return
      }
      // 如果关闭的是当前标签: 优先选右边的, 没有就选左边; 只剩它一个就回首页。
      // 原来第一个标签固定取 tags[1], 标签栏只剩一个时是 undefined, 保存文章后
      // 这里抛 TypeError, 页面既不跳走也不再响应后续操作
      if (path === this.activeTag) {
        const next = index === 0 ? this.tags[1] : this.tags[index - 1]
        // 先等跳转结果: 编辑页有未保存修改时确认框点「取消」会中止导航
        // (push 返回 NavigationFailure), 这时标签栏必须保持原样
        const failure = await router.push(next?.path ?? '/')
        if (failure) {
          return
        }
      }
      this.setTags(this.tags.filter(tag => tag.path !== path))
    },
    /**
     * 关闭其他标签
     * @param {string} path
     */
    async removeOther(path = this.activeTag) {
      const target = this.tags.find(tag => tag.path === path)
      // 点击的不是当前标签时, 会把当前标签关掉, 需要先跳过去;
      // 跳转被「未保存修改」取消时就什么都不做
      if (target && path !== this.activeTag) {
        const failure = await router.push(path)
        if (failure) {
          return
        }
      }
      this.setTags(this.tags.filter(tag => tag.path === path))
    },
    /**
     * 关闭左侧标签
     * @param {string} path
     */
    async removeLeft(path) {
      const curIndex = this.tags.findIndex(item => item.path === path)
      if (curIndex === -1) {
        return
      }
      // 过滤出右边的标签
      const filterTags = this.tags.filter((item, index) => index >= curIndex)
      // 如果当前浏览的标签被关闭, 先确认能跳过去再改标签栏
      if (!filterTags.some(item => item.path === this.activeTag)) {
        const failure = await router.push(filterTags[filterTags.length - 1].path)
        if (failure) {
          return
        }
      }
      this.setTags(filterTags)
    },
    /**
     * 关闭右侧标签
     * @param {string} path
     */
    async removeRight(path) {
      const curIndex = this.tags.findIndex(item => item.path === path)
      if (curIndex === -1) {
        return
      }
      // 过滤出左边的标签
      const filterTags = this.tags.filter((item, index) => index <= curIndex)
      // 如果当前浏览的标签被关闭, 先确认能跳过去再改标签栏
      if (!filterTags.some(item => item.path === this.activeTag)) {
        const failure = await router.push(filterTags[filterTags.length - 1].path)
        if (failure) {
          return
        }
      }
      this.setTags(filterTags)
    },
    /**
     * 重置标签
     */
    resetTags() {
      this.$reset()
    },
    /**
     * 刷新页面
     * @description 效果并非按 F5 刷新整个网页, 而是模拟刷新 (nextTick + 滚动到顶部)
     */
    async reloadTag() {
      window.$loadingBar.start()

      // 配合 v-if="reloading" 实现白屏效果, 见 layout/index.vue
      this.reloading = false
      await nextTick() // 将回调延迟到下次 DOM 更新循环之后执行
      this.reloading = true

      // 滚动到顶部, 模拟刷新
      setTimeout(() => {
        document.documentElement.scrollTo({ left: 0, top: 0 })
        window.$loadingBar.finish()
      }, 100)
    },
  },
})
