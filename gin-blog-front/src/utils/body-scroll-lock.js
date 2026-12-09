/*
页面滚动锁

弹窗、抽屉、图片预览都会锁 body 滚动。各自保存 / 还原 document.body.style.overflow
在只有一个浮层时没问题，但登录 ↔ 注册 / 忘记密码这类「先开新的再关旧的」流程里，
后打开的实例会把 'hidden' 当成原始值记下来，等它关闭时又写回 'hidden' ——
切换几次之后页面就永久不能滚动了。

这里只在第一个浮层打开时记一次原始值，按引用计数加锁，全部关闭后统一还原；
重复解锁是空操作，调用方不用自己配对到恰好一次。
*/
let lockCount = 0
let overflowBeforeLock = ''

export function lockBodyScroll() {
  if (lockCount === 0) {
    overflowBeforeLock = document.body.style.overflow
  }
  lockCount += 1
  document.body.style.overflow = 'hidden'
}

export function unlockBodyScroll() {
  if (lockCount === 0) {
    return
  }
  lockCount -= 1
  if (lockCount === 0) {
    document.body.style.overflow = overflowBeforeLock
    overflowBeforeLock = ''
  }
}
