<script setup>
import { useMediaQuery } from '@vueuse/core'
import { onBeforeUnmount, onMounted, ref } from 'vue'

import { useAppStore } from '@/store'

/*
氛围光: 两团缓慢漂移的柔光 + 一个跟随指针的聚光。

- 纯装饰: aria-hidden, 不接收指针事件, 不影响布局
- 只改 transform / CSS 变量, 不做重绘密集的操作
- 触屏、减少动效、用户关掉特效时都不启动指针跟随
*/
const appStore = useAppStore()
const layer = ref(null)
const finePointer = useMediaQuery('(hover: hover) and (pointer: fine)')
const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

let raf = 0
let targetX = 0.5
let targetY = 0.3
let currentX = targetX
let currentY = targetY

function applySpot() {
  layer.value?.style.setProperty('--spot-x', `${(currentX * 100).toFixed(2)}%`)
  layer.value?.style.setProperty('--spot-y', `${(currentY * 100).toFixed(2)}%`)
}

function tick() {
  const dx = targetX - currentX
  const dy = targetY - currentY
  currentX += dx * 0.08
  currentY += dy * 0.08
  applySpot()
  // 追到目标附近就停, 不常驻 rAF
  raf = Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001 ? requestAnimationFrame(tick) : 0
}

function onPointerMove(event) {
  if (!appStore.effects || !finePointer.value || reducedMotion.value) {
    return
  }
  targetX = event.clientX / window.innerWidth
  targetY = event.clientY / window.innerHeight
  if (!raf) {
    raf = requestAnimationFrame(tick)
  }
}

onMounted(() => {
  applySpot()
  window.addEventListener('pointermove', onPointerMove, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onPointerMove)
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
  }
})
</script>

<template>
  <div ref="layer" class="ambient-layer" aria-hidden="true">
    <span class="ambient-blob ambient-blob-a" />
    <span class="ambient-blob ambient-blob-b" />
    <span class="ambient-spot" />
  </div>
</template>
