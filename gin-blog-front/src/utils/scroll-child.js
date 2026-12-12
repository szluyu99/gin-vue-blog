/**
 * 把容器里的某个子元素滚到可见区域内。
 *
 * 目录卡片在宽屏上限制了最大高度、自己可以滚动; 正文滚到下一节时,
 * 高亮项可能已经滚出卡片可见范围, 把它拉回来。
 *
 * 只在确实超出上下边界时改 scrollTop, 已经可见的元素不打扰;
 * 返回是否真的滚动过, 没滚动时调用方不用做别的。
 *
 * @param {HTMLElement | null | undefined} container 可滚动容器
 * @param {HTMLElement | null | undefined} child 要显示的子元素
 * @param {number} padding 距离上下边缘至少留多少像素
 */
export function keepChildVisible(container, child, padding = 8) {
  if (!container || !child) {
    return false
  }
  // 容器本身没在滚动: 平时目录不长, 不需要动 scrollTop
  if (container.scrollHeight <= container.clientHeight + 1) {
    return false
  }
  const box = container.getBoundingClientRect()
  const item = child.getBoundingClientRect()
  let delta = 0
  if (item.top < box.top + padding) {
    delta = item.top - box.top - padding
  }
  else if (item.bottom > box.bottom - padding) {
    delta = item.bottom - box.bottom + padding
  }
  if (!delta) {
    return false
  }
  container.scrollTop += delta
  return true
}
