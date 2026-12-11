<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'

import { prefersReducedMotion } from '@/utils/motion'

/*
数字滚动: 值变化时从当前数字缓动到新值。

首页的统计和文章阅读量都是先渲染 0、接口回来再变成真实数字,
直接跳变像闪了一下; 700ms 的缓动让数字「长」上去。
初值不做动画 (列表缓存 / 首屏已经是真实值时), 减少动效时直接显示结果。
*/
const props = defineProps({
  value: { type: Number, default: 0 },
  duration: { type: Number, default: 700 },
})

const display = ref(Math.max(0, Math.round(Number(props.value) || 0)))
let raf = 0
let startAt = 0
let from = display.value
let target = display.value

function stop() {
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
  }
}

function step(now) {
  const t = Math.min(1, (now - startAt) / props.duration)
  // easeOutCubic: 先快后慢, 数字接近目标时不会抖
  const eased = 1 - (1 - t) ** 3
  display.value = Math.round(from + (target - from) * eased)
  if (t < 1) {
    raf = requestAnimationFrame(step)
  }
  else {
    raf = 0
    display.value = target
  }
}

watch(() => props.value, (value) => {
  stop()
  const next = Math.max(0, Math.round(Number(value) || 0))
  if (next === display.value) {
    return
  }
  if (prefersReducedMotion() || props.duration <= 0) {
    display.value = next
    return
  }
  from = display.value
  target = next
  startAt = performance.now()
  raf = requestAnimationFrame(step)
})

onBeforeUnmount(stop)
</script>

<template>
  <span class="tabular-nums">{{ display }}</span>
</template>
