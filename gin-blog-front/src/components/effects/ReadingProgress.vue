<script setup>
import { useWindowScroll, watchThrottled } from '@vueuse/core'
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'

/*
文章页顶部的一条阅读进度线。

侧边工具条上的圆环进度在手机上常被收起来, 正文又很长, 顶部这条线
让读者随时知道「还剩多少」。只改 transform, 不触发重排, 不拦点击。
文章页以外不渲染, 打印时隐藏。
*/
const route = useRoute()
const progress = ref(0)
const { y } = useWindowScroll()

function update() {
  const doc = document.documentElement
  const max = doc.scrollHeight - window.innerHeight
  progress.value = max > 0 ? Math.min(1, Math.max(0, y.value / max)) : 0
}

onMounted(update)
watchThrottled(y, update, { throttle: 120 })
</script>

<template>
  <div
    v-if="route?.name === 'Article'"
    class="reading-progress"
    aria-hidden="true"
    :class="{ 'is-active': progress > 0 }"
  >
    <div class="reading-progress-bar" :style="{ transform: `scaleX(${progress})` }" />
  </div>
</template>

<style scoped>
.reading-progress {
  position: fixed;
  top: 0;
  right: 0;
  left: 0;
  z-index: 12;
  height: 3px;
  overflow: hidden;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.2s ease;
}

.reading-progress.is-active {
  opacity: 1;
}

.reading-progress-bar {
  width: 100%;
  height: 100%;
  background: linear-gradient(90deg, rgb(var(--c-primary)), rgb(var(--c-accent)));
  box-shadow: 0 0 10px rgb(var(--c-primary) / 0.55);
  transform-origin: left center;
  will-change: transform;
}

@media print {
  .reading-progress {
    display: none;
  }
}
</style>
