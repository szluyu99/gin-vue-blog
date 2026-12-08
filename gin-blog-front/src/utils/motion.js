/**
 * 系统是否开启了「减少动态效果」
 *
 * CSS 动画和过渡已经按这个偏好降级了; JS 里的平滑滚动也要一起降级 ——
 * 长距离滚动同样会让前庭功能敏感的用户不适, 浏览器不会替 JS 的 behavior: 'smooth' 降级。
 */
export function prefersReducedMotion() {
  return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
}

/** 给 window.scrollTo / scrollIntoView 用的 behavior */
export function scrollBehavior() {
  return prefersReducedMotion() ? 'auto' : 'smooth'
}
