<script setup>
import { useMediaQuery } from '@vueuse/core'
import { onBeforeUnmount, onMounted, ref } from 'vue'

import { useAppStore } from '@/store'

/*
氛围光: 两团缓慢漂移的柔光 + 一个跟随指针的聚光 + 一层上浮的光点。

- 纯装饰: aria-hidden, 不接收指针事件, 不影响布局
- 只改 transform / CSS 变量, 不做重绘密集的操作
- 触屏、减少动效、用户关掉特效时都不启动指针跟随
*/
const appStore = useAppStore()
const layer = ref(null)

/*
漂浮光点: 12 颗错开延迟的小亮点, 从页面底部慢慢飘到顶部。
位置 / 周期 / 漂移量写死成数据而不是 nth-child, 改一颗不影响其它颗;
纯 CSS transform 动画, 只在桌面且未开启减少动效时显示 (见 ambient.css)。
*/
const MOTES = [
  { left: '6%', delay: '-2s', duration: '26s', size: '5px', drift: '2vw' },
  { left: '14%', delay: '-14s', duration: '32s', size: '3px', drift: '-3vw' },
  { left: '23%', delay: '-8s', duration: '29s', size: '4px', drift: '4vw' },
  { left: '31%', delay: '-20s', duration: '35s', size: '6px', drift: '-2vw' },
  { left: '40%', delay: '-5s', duration: '24s', size: '3px', drift: '3vw' },
  { left: '48%', delay: '-17s', duration: '31s', size: '5px', drift: '-4vw' },
  { left: '56%', delay: '-11s', duration: '27s', size: '4px', drift: '2vw' },
  { left: '64%', delay: '-25s', duration: '34s', size: '3px', drift: '-2vw' },
  { left: '72%', delay: '-7s', duration: '28s', size: '6px', drift: '3vw' },
  { left: '80%', delay: '-19s', duration: '33s', size: '4px', drift: '-3vw' },
  { left: '88%', delay: '-4s', duration: '25s', size: '5px', drift: '2vw' },
  { left: '95%', delay: '-22s', duration: '36s', size: '3px', drift: '-2vw' },
]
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
    <span
      v-for="(mote, i) in MOTES" :key="i"
      class="ambient-mote"
      :style="{
        'left': mote.left,
        '--mote-delay': mote.delay,
        '--mote-duration': mote.duration,
        '--mote-size': mote.size,
        '--mote-drift': mote.drift,
      }"
    />
  </div>
</template>
