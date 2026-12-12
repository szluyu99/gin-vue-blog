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

/*
樱花风格专属: 从顶部慢慢飘落的花瓣。
其它风格不渲染这层, 不在 DOM 里留空节点; 关特效 / 减少动效 / 窄屏时由 CSS 隐藏。
每片大小、下落周期、横向摆动都错开, 看起来才不像一排同步的雨点。
*/
const PETALS = [
  { left: '4%', delay: '-6s', duration: '19s', size: '10px', drift: '6vw', spin: '220deg' },
  { left: '13%', delay: '-15s', duration: '24s', size: '13px', drift: '-5vw', spin: '-260deg' },
  { left: '22%', delay: '-2s', duration: '17s', size: '9px', drift: '4vw', spin: '180deg' },
  { left: '31%', delay: '-11s', duration: '22s', size: '12px', drift: '-6vw', spin: '320deg' },
  { left: '43%', delay: '-19s', duration: '26s', size: '11px', drift: '5vw', spin: '-200deg' },
  { left: '54%', delay: '-4s', duration: '18s', size: '9px', drift: '-4vw', spin: '260deg' },
  { left: '63%', delay: '-13s', duration: '23s', size: '14px', drift: '6vw', spin: '-300deg' },
  { left: '73%', delay: '-8s', duration: '20s', size: '10px', drift: '-5vw', spin: '240deg' },
  { left: '84%', delay: '-17s', duration: '25s', size: '12px', drift: '4vw', spin: '-180deg' },
  { left: '93%', delay: '-3s', duration: '21s', size: '9px', drift: '-6vw', spin: '280deg' },
]

/*
森林风格专属: 几片慢慢打转落下的树叶。
和三月的樱花错开季节, 用黄绿两色交替, 落在深色底上也有层次。
*/
const LEAVES = [
  { left: '6%', delay: '-5s', duration: '18s', size: '12px', drift: '7vw', spin: '260deg', color: '#9ccf7a' },
  { left: '17%', delay: '-12s', duration: '22s', size: '15px', drift: '-6vw', spin: '-300deg', color: '#d8b35a' },
  { left: '29%', delay: '-2s', duration: '16s', size: '10px', drift: '5vw', spin: '200deg', color: '#bfe09b' },
  { left: '41%', delay: '-16s', duration: '24s', size: '14px', drift: '-7vw', spin: '-240deg', color: '#7fb867' },
  { left: '55%', delay: '-8s', duration: '19s', size: '11px', drift: '6vw', spin: '320deg', color: '#d8b35a' },
  { left: '68%', delay: '-19s', duration: '23s', size: '13px', drift: '-5vw', spin: '-220deg', color: '#a7d18a' },
  { left: '79%', delay: '-4s', duration: '17s', size: '10px', drift: '6vw', spin: '280deg', color: '#c9a24c' },
  { left: '92%', delay: '-14s', duration: '21s', size: '14px', drift: '-6vw', spin: '-260deg', color: '#8fc477' },
]

/*
初雪风格专属: 细碎的雪点从顶部慢慢落下, 交错着打横。
浅色主题用很淡的冰蓝, 深色主题用白色; 同样只在桌面且开特效时显示。
*/
const SNOW = [
  { left: '5%', delay: '-3s', duration: '15s', size: '5px', drift: '3vw' },
  { left: '12%', delay: '-11s', duration: '19s', size: '3px', drift: '-2vw' },
  { left: '19%', delay: '-7s', duration: '17s', size: '6px', drift: '4vw' },
  { left: '27%', delay: '-16s', duration: '22s', size: '4px', drift: '-3vw' },
  { left: '35%', delay: '-2s', duration: '14s', size: '7px', drift: '2vw' },
  { left: '43%', delay: '-13s', duration: '20s', size: '3px', drift: '-4vw' },
  { left: '51%', delay: '-9s', duration: '18s', size: '5px', drift: '3vw' },
  { left: '59%', delay: '-19s', duration: '24s', size: '4px', drift: '-2vw' },
  { left: '67%', delay: '-5s', duration: '16s', size: '6px', drift: '4vw' },
  { left: '74%', delay: '-14s', duration: '21s', size: '3px', drift: '-3vw' },
  { left: '82%', delay: '-8s', duration: '17s', size: '5px', drift: '2vw' },
  { left: '89%', delay: '-18s', duration: '23s', size: '4px', drift: '-4vw' },
  { left: '95%', delay: '-4s', duration: '15s', size: '6px', drift: '3vw' },
  { left: '48%', delay: '-21s', duration: '25s', size: '2px', drift: '-2vw' },
]

/*
琥珀风格专属: 几片金色小叶慢慢打转落下, 和蜜糖棕的主色呼应。
数量比森林少一点, 不抢正文; 同样只在桌面且开特效时显示。
*/
const GINKGO = [
  { left: '7%', delay: '-6s', duration: '19s', size: '10px', drift: '6vw', spin: '240deg', color: '#e3b04b' },
  { left: '19%', delay: '-13s', duration: '23s', size: '12px', drift: '-5vw', spin: '-280deg', color: '#d98324' },
  { left: '31%', delay: '-3s', duration: '17s', size: '8px', drift: '5vw', spin: '200deg', color: '#f2c14e' },
  { left: '44%', delay: '-17s', duration: '25s', size: '11px', drift: '-6vw', spin: '-240deg', color: '#c47f1a' },
  { left: '58%', delay: '-9s', duration: '20s', size: '9px', drift: '6vw', spin: '300deg', color: '#e3b04b' },
  { left: '71%', delay: '-20s', duration: '24s', size: '12px', drift: '-5vw', spin: '-220deg', color: '#d98324' },
  { left: '84%', delay: '-5s', duration: '18s', size: '8px', drift: '5vw', spin: '260deg', color: '#f2c14e' },
  { left: '94%', delay: '-15s', duration: '22s', size: '10px', drift: '-6vw', spin: '-260deg', color: '#c47f1a' },
]
/*
深色模式的星点: 铺在氛围光最下面, 缓慢明灭。
只在暗色主题渲染 (浅色下白点看不见, 也没必要占 DOM);
关特效、减少动效、窄屏时由 CSS 隐藏。
*/
const STARS = [
  { left: '3%', top: '12%', delay: '-1.2s', duration: '3.8s', size: '2px' },
  { left: '8%', top: '34%', delay: '-2.6s', duration: '5.1s', size: '1px' },
  { left: '13%', top: '68%', delay: '-0.4s', duration: '4.4s', size: '2px' },
  { left: '18%', top: '22%', delay: '-3.1s', duration: '6.2s', size: '1px' },
  { left: '24%', top: '84%', delay: '-1.8s', duration: '4.9s', size: '2px' },
  { left: '29%', top: '47%', delay: '-4.2s', duration: '5.6s', size: '1px' },
  { left: '35%', top: '9%', delay: '-0.9s', duration: '3.5s', size: '2px' },
  { left: '41%', top: '73%', delay: '-2.2s', duration: '6.4s', size: '1px' },
  { left: '47%', top: '29%', delay: '-3.7s', duration: '4.2s', size: '3px' },
  { left: '52%', top: '58%', delay: '-1.1s', duration: '5.3s', size: '1px' },
  { left: '58%', top: '15%', delay: '-2.9s', duration: '4.7s', size: '2px' },
  { left: '63%', top: '88%', delay: '-0.6s', duration: '5.9s', size: '1px' },
  { left: '68%', top: '41%', delay: '-3.4s', duration: '3.9s', size: '2px' },
  { left: '73%', top: '7%', delay: '-1.5s', duration: '6.1s', size: '1px' },
  { left: '78%', top: '63%', delay: '-2.4s', duration: '4.5s', size: '2px' },
  { left: '83%', top: '26%', delay: '-4.6s', duration: '5.4s', size: '1px' },
  { left: '88%', top: '79%', delay: '-0.8s', duration: '4.1s', size: '3px' },
  { left: '92%', top: '38%', delay: '-3.2s', duration: '6.3s', size: '1px' },
  { left: '96%', top: '67%', delay: '-1.9s', duration: '5.2s', size: '2px' },
  { left: '11%', top: '88%', delay: '-3.9s', duration: '4.8s', size: '1px' },
  { left: '56%', top: '91%', delay: '-2.1s', duration: '6.0s', size: '2px' },
  { left: '86%', top: '52%', delay: '-4.4s', duration: '3.6s', size: '1px' },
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
    <template v-if="appStore.isDark">
      <span
        v-for="(star, i) in STARS" :key="`star-${i}`"
        class="ambient-star"
        :style="{
          'left': star.left,
          'top': star.top,
          '--star-delay': star.delay,
          '--star-duration': star.duration,
          '--star-size': star.size,
        }"
      />
      <!-- 隔一阵划过一颗流星; 同一层里只放一颗, 不和星点抢注意力 -->
      <span class="ambient-meteor" />
    </template>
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
    <template v-if="appStore.style === 'sakura'">
      <span
        v-for="(petal, i) in PETALS" :key="`petal-${i}`"
        class="ambient-petal"
        :style="{
          'left': petal.left,
          '--petal-delay': petal.delay,
          '--petal-duration': petal.duration,
          '--petal-size': petal.size,
          '--petal-drift': petal.drift,
          '--petal-spin': petal.spin,
        }"
      />
    </template>
    <template v-if="appStore.style === 'forest'">
      <span
        v-for="(leaf, i) in LEAVES" :key="`leaf-${i}`"
        class="ambient-leaf"
        :style="{
          'left': leaf.left,
          '--leaf-delay': leaf.delay,
          '--leaf-duration': leaf.duration,
          '--leaf-size': leaf.size,
          '--leaf-drift': leaf.drift,
          '--leaf-spin': leaf.spin,
          '--leaf-color': leaf.color,
        }"
      />
    </template>
    <template v-if="appStore.style === 'snow'">
      <span
        v-for="(flake, i) in SNOW" :key="`snow-${i}`"
        class="ambient-snow"
        :style="{
          'left': flake.left,
          '--snow-delay': flake.delay,
          '--snow-duration': flake.duration,
          '--snow-size': flake.size,
          '--snow-drift': flake.drift,
        }"
      />
    </template>
    <template v-if="appStore.style === 'amber'">
      <span
        v-for="(leaf, i) in GINKGO" :key="`ginkgo-${i}`"
        class="ambient-ginkgo"
        :style="{
          'left': leaf.left,
          '--leaf-drift': leaf.drift,
          '--leaf-spin': leaf.spin,
          '--ginkgo-delay': leaf.delay,
          '--ginkgo-duration': leaf.duration,
          '--ginkgo-size': leaf.size,
          '--ginkgo-color': leaf.color,
        }"
      />
    </template>
  </div>
</template>
