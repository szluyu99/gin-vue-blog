import { onBeforeUnmount } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'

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
    if (!isDirty.value) {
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
