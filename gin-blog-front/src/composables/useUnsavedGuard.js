import { onBeforeUnmount } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'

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
    if (!isDirty.value) {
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
