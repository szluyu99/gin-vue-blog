/*
卡片轻微 3D 倾斜 + 高光: 指针在卡片内移动时按位置算两个角度和光斑坐标。

用指令而不是组件/composable: 列表里一屏几十张卡片, 每张各有自己的角度,
用响应式共享状态会让所有卡片一起动; 指令直接写元素 style, 零额外渲染。

只在「有精确指针 + 没开减少动效 + 用户没关特效」时生效; 触屏和窄屏完全不挂开销。
*/

function enabled() {
  if (document.documentElement.dataset.effects === 'off') {
    return false
  }
  return !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches
    && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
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

export const vTilt = {
  mounted(el) {
    el.classList.add('tilt-card')
    el.addEventListener('pointermove', onPointerMove, { passive: true })
    el.addEventListener('pointerleave', () => reset(el), { passive: true })
  },
  unmounted(el) {
    el.removeEventListener('pointermove', onPointerMove)
  },
}
