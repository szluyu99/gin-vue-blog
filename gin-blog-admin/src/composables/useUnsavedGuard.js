import { onBeforeUnmount } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'

/*
退出登录 / 被强制下线时, 登录态已经清掉、必须离开当前页面。
这时如果编辑页的「有未保存的修改」还能取消, 会停在「已经登出但页面
还在」的半截状态: 菜单和页签都没了, 点哪里都被踢回登录页。
这里给退出流程一个跳过标记, 只在跳转登录页期间生效。
*/
let skipGuard = false

export function skipUnsavedGuard() {
  skipGuard = true
}

export function resetSkipUnsavedGuard() {
  skipGuard = false
}

/**
 * 编辑页的「未保存提醒」
 *
 * - 站内跳转 (点别的菜单、关顶部页签): 有改动时弹确认框, 取消就留下
 * - 关闭 / 刷新浏览器标签: 只能用浏览器自带的确认框
 * @param {import('vue').Ref<boolean>} isDirty 是否有未保存的改动
 * @returns {{ confirmLeave: () => true | Promise<boolean> }} confirmLeave 暴露出来方便测试
 */
export function useUnsavedGuard(isDirty) {
  function confirmLeave() {
    if (!isDirty.value || skipGuard) {
      return true
    }
    return new Promise((resolve) => {
      window.$dialog.confirm({
        title: '有未保存的修改',
        content: '离开后这次的修改会丢失，确定离开吗？',
        confirm: () => resolve(true),
        cancel: () => resolve(false),
        onClose: () => resolve(false),
      })
    })
  }
  onBeforeRouteLeave(() => confirmLeave())
  // 同一路由记录内只换参数 (从一个「修改文章」页签切到另一个) 不会触发 leave,
  // 页面会按新的 fullPath 重新拉取文章, 未保存内容无声丢失
  onBeforeRouteUpdate(() => confirmLeave())

  function onBeforeUnload(e) {
    if (isDirty.value) {
      e.preventDefault()
      e.returnValue = ''
    }
  }
  window.addEventListener('beforeunload', onBeforeUnload)
  onBeforeUnmount(() => window.removeEventListener('beforeunload', onBeforeUnload))

  return { confirmLeave }
}
