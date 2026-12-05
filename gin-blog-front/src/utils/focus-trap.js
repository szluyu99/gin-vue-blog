// 弹窗/抽屉共用的焦点工具。
// 关闭时组件会加 inert, 但打开时背后的页面仍然可聚焦; 不拦 Tab 的话,
// 键盘用户按几下就跳出弹窗去操作后面的页面了。

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/**
 * 把焦点放到容器里的第一个可聚焦元素; 没有就聚焦容器本身。
 * @param {HTMLElement | null} container
 */
export function focusFirstWithin(container) {
  const target = container?.querySelector(FOCUSABLE_SELECTOR) || container
  target?.focus?.()
}

/**
 * 处理 Tab / Shift+Tab, 让焦点在容器内循环。
 * @param {KeyboardEvent} event
 * @param {HTMLElement | null} container
 */
export function trapTabKey(event, container) {
  if (!container) {
    return
  }
  const nodes = [...container.querySelectorAll(FOCUSABLE_SELECTOR)]
  if (!nodes.length) {
    event.preventDefault()
    container.focus()
    return
  }
  const first = nodes[0]
  const last = nodes[nodes.length - 1]

  // 焦点已经在容器外(点过遮罩、脚本改了焦点等): 下一 Tab 从第一个开始
  if (!container.contains(document.activeElement)) {
    event.preventDefault()
    first.focus()
    return
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  }
  else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}
