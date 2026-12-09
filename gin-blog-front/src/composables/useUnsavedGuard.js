import { onBeforeUnmount } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'

/*
退出登录 / 会话失效时登录态已经清掉、必须离开当前页面。
这时如果个人中心的「有未保存的修改」还能取消, 会停在
「已经登出但页面还在」的半截状态: 表单一点就 401, 又被弹出登录框。
这里给退出流程一个跳过标记, 只在离开页面期间生效。

用计数而不是布尔: 连点退出时第二次会被 userStore.loggingOut 挡下并
立刻走 finally, 布尔标记会被提前复位, 第一次退出的跳转反而弹确认框。
*/
let skipGuardDepth = 0

export function skipUnsavedGuard() {
  skipGuardDepth += 1
}

export function resetSkipUnsavedGuard() {
  // 只减去本次的标记, 嵌套的退出流程互不影响
  if (skipGuardDepth > 0) {
    skipGuardDepth -= 1
  }
}

/**
 * 前台长表单的「未保存提醒」（后台用 Naive UI 的确认框，前台没有组件库，用原生 confirm）
 *
 * - 站内跳转: 有改动时弹确认框，取消就留在当前页
 * - 关闭 / 刷新浏览器标签: 交给浏览器自带的确认框
 * @param {import('vue').Ref<boolean>} isDirty 是否有未保存的改动
 * @returns {{ confirmLeave: () => boolean }} confirmLeave 暴露出来方便测试
 */
export function useUnsavedGuard(isDirty) {
  function confirmLeave() {
    if (!isDirty.value || skipGuardDepth > 0) {
      return true
    }
    // 前台没有组件库的确认框, 离开提醒用浏览器原生 confirm; 后台用的是 Naive UI 的 dialog
    // eslint-disable-next-line no-alert -- 原生确认框是前台唯一现成的阻塞式确认
    return window.confirm('有未保存的修改，离开后这次填的内容会丢失，确定离开吗？')
  }
  onBeforeRouteLeave(() => confirmLeave())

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
