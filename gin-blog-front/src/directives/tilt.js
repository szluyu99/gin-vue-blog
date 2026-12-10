/*
卡片轻微 3D 倾斜 + 高光: 指针在卡片内移动时按位置算两个角度和光斑坐标。

用指令而不是组件/composable: 列表里一屏几十张卡片, 每张各有自己的角度,
用响应式共享状态会让所有卡片一起动; 指令直接写元素 style, 零额外渲染。

只在「有精确指针 + 没开减少动效 + 用户没关特效」时生效; 触屏和窄屏完全不挂开销。
*/

// 媒体查询只建一次: 指针在卡片上移动时每张卡片都会走到这里, 每次新建
// MediaQueryList 是白开销。查询结果会随系统设置变化, matches 每次现读即可。
const mediaQueries = {}
function mediaMatches(query) {
  if (!window.matchMedia) {
    return false
  }
  if (!mediaQueries[query]) {
    mediaQueries[query] = window.matchMedia(query)
  }
  return mediaQueries[query].matches
}

function enabled() {
  if (document.documentElement.dataset.effects === 'off') {
    return false
  }
  return mediaMatches('(hover: hover) and (pointer: fine)')
    && !mediaMatches('(prefers-reduced-motion: reduce)')
}

/** 测试用: 清掉缓存的 MediaQueryList */
export function resetTiltMediaQueries() {
  for (const key of Object.keys(mediaQueries)) {
    delete mediaQueries[key]
  }
}

// 角度很小: 高级感来自「有反馈」, 不是把卡片翻过来
const MAX_TILT_X = 4
const MAX_TILT_Y = 6

function onPointerMove(event) {
  if (!enabled()) {
    return
  }
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.width || !rect.height) {
    return
  }
  const px = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1)
  const py = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1)
  const el = event.currentTarget
  el.style.setProperty('--tilt-x', `${((0.5 - py) * MAX_TILT_X).toFixed(2)}deg`)
  el.style.setProperty('--tilt-y', `${((px - 0.5) * MAX_TILT_Y).toFixed(2)}deg`)
  el.style.setProperty('--glare-x', `${(px * 100).toFixed(1)}%`)
  el.style.setProperty('--glare-y', `${(py * 100).toFixed(1)}%`)
}

function reset(el) {
  for (const name of ['--tilt-x', '--tilt-y', '--glare-x', '--glare-y']) {
    el.style.removeProperty(name)
  }
}

// 每张卡片各自的离开处理: 卸载时要按同一个函数引用移除, 不能现写一个箭头函数
const leaveHandlers = new WeakMap()

export const vTilt = {
  mounted(el) {
    el.classList.add('tilt-card')
    const onLeave = () => reset(el)
    leaveHandlers.set(el, onLeave)
    el.addEventListener('pointermove', onPointerMove, { passive: true })
    el.addEventListener('pointerleave', onLeave, { passive: true })
  },
  unmounted(el) {
    el.removeEventListener('pointermove', onPointerMove)
    const onLeave = leaveHandlers.get(el)
    if (onLeave) {
      el.removeEventListener('pointerleave', onLeave)
      leaveHandlers.delete(el)
    }
  },
}
