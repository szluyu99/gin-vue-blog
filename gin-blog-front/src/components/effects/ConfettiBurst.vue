<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'

import { useAppStore } from '@/store'
import { prefersReducedMotion } from '@/utils/motion'
import { petBus } from '@/utils/pet'

/*
读到文末的庆祝彩带。

桌宠已经会在「读完」时夸一句, 这里补一层视觉反馈: 从屏幕下方中间
炸开一把纸屑, 两秒后自然落出画面。纯装饰, 不拦点击也不进读屏。

触发条件:
- 只认桌宠总线的 finish 事件 (DeskPet 在一篇文章里只会发一次)
- 访客关掉了特效、或系统开了「减少动态效果」时不撒
- 彩带播完自动清空, 不常驻 DOM
*/
const PIECE_COUNT = 28
const COLORS = ['#f472b6', '#fbbf24', '#34d399', '#60a5fa', '#a78bfa', '#fb7185']
const LIFETIME = 2800

const appStore = useAppStore()
const pieces = ref([])
let timer = 0
let seq = 0

function makePieces() {
  return Array.from({ length: PIECE_COUNT }, () => {
    // 左右散开 + 先向上抛, 最后被「重力」拉回画面下方
    const dx = Math.round((Math.random() - 0.5) * 380)
    const up = -Math.round(200 + Math.random() * 220)
    const spin = Math.round((Math.random() - 0.5) * 900)
    const size = 6 + Math.round(Math.random() * 4)
    const color = COLORS[Math.floor(Math.random() * COLORS.length)]
    return {
      id: ++seq,
      style: [
        `--dx:${dx}px`,
        `--up:${up}px`,
        `--spin:${spin}deg`,
        `--size:${size}px`,
        `--color:${color}`,
        `--delay:${Math.round(Math.random() * 120)}ms`,
        `--duration:${1600 + Math.round(Math.random() * 500)}ms`,
        `--radius:${Math.random() > 0.45 ? '999px' : '2px'}`,
      ].join(';'),
    }
  })
}

function burst() {
  pieces.value = makePieces()
  clearTimeout(timer)
  timer = setTimeout(() => {
    pieces.value = []
  }, LIFETIME)
}

watch(
  () => petBus.event,
  (event) => {
    if (event?.type !== 'finish') {
      return
    }
    if (!appStore.effects || prefersReducedMotion()) {
      return
    }
    burst()
  },
)

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div v-if="pieces.length" class="confetti-layer" aria-hidden="true">
    <span v-for="piece in pieces" :key="piece.id" class="confetti-piece" :style="piece.style" />
  </div>
</template>

<style scoped>
.confetti-layer {
  position: fixed;
  inset: 0;
  z-index: 15;
  overflow: hidden;
  pointer-events: none;
  contain: strict;
}

.confetti-piece {
  position: absolute;
  bottom: 14vh;
  left: 50%;
  width: var(--size);
  height: calc(var(--size) * 1.6);
  border-radius: var(--radius);
  background: var(--color);
  opacity: 0;
  will-change: transform, opacity;
  animation: confetti-burst var(--duration) cubic-bezier(0.16, 0.84, 0.36, 1) var(--delay) forwards;
}

@keyframes confetti-burst {
  0% {
    transform: translate3d(-50%, 0, 0) rotate(0deg);
    opacity: 0;
  }

  10% {
    opacity: 1;
  }

  45% {
    transform: translate3d(calc(-50% + var(--dx) * 0.7), var(--up), 0) rotate(calc(var(--spin) * 0.6));
    opacity: 1;
  }

  100% {
    transform: translate3d(calc(-50% + var(--dx)), calc(var(--up) + 52vh), 0) rotate(var(--spin));
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .confetti-layer {
    display: none;
  }
}

@media print {
  .confetti-layer {
    display: none;
  }
}
</style>
