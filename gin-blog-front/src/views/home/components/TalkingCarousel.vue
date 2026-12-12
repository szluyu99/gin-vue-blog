<script setup>
import { onMounted, onUnmounted, ref } from 'vue'

import api from '@/api'
import { getOneSentence, getRandomSentence } from '@/utils'

// 首页轮播: 有说说就轮播真实内容, 没有(或接口挂了)退回一言兜底
const sentence = ref(getRandomSentence())
const index = ref(0)
const talks = ref([])
// 当前展示的是哪条说说: 点句子直接进详情, 一言兜底时没有链接
const currentTalkId = ref(0)
let timer = null

// 鼠标悬停 / 键盘聚焦在轮播上时暂停, 正在读的那句不会被换掉 (WCAG 2.2.2 可暂停);
// 标签页在后台时也不换, 没人看的时候不用去请求一言
const hovering = ref(false)
const focused = ref(false)
// 触屏没有悬停, 只能靠一个明确的按钮暂停 / 继续 (WCAG 2.2.2)
const paused = ref(false)
const reducedMotion = ref(false)

// force: 首次加载时总要换上第一条, 不受暂停条件影响
async function rotate(force = false) {
  if (!force && (paused.value || hovering.value || focused.value || document.hidden)) {
    return
  }
  if (talks.value.length) {
    const talk = talks.value[index.value % talks.value.length]
    sentence.value = talk.content
    currentTalkId.value = talk.id
    index.value++
  }
  else {
    currentTalkId.value = 0
    sentence.value = await getOneSentence()
  }
}

// 首屏接口还没回来就切走的话, onUnmounted 已经跑过, 这时再建定时器就永远没人清,
// 每 5 秒空转一次、组件也回收不了。用 disposed 拦住这之后的创建工作
let disposed = false

onMounted(async () => {
  try {
    const resp = await api.getTalks({ page_num: 1, page_size: 5 })
    talks.value = resp.data?.page_data ?? []
  }
  catch (err) {
    console.error(err)
  }
  if (disposed) {
    return
  }

  await rotate(true)
  // 系统开了「减少动态效果」就不自动翻: 内容自己会变, 对阅读也是一种打扰;
  // 用户想换一条可以进说说页, 悬停 / 聚焦暂停仍然保留
  reducedMotion.value = !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  if (disposed || reducedMotion.value) {
    return
  }
  timer = setInterval(rotate, 5000)
})

onUnmounted(() => {
  disposed = true
  clearInterval(timer)
})
</script>

<template>
  <div
    class="card-view card-enter"
    @mouseenter="hovering = true" @mouseleave="hovering = false"
    @focusin="focused = true" @focusout="focused = false"
  >
    <div class="flex text-center">
      <!-- 只是装饰图标, 原来是个什么都不做的空 button, 读屏会念「按钮」 -->
      <span class="i-mdi-chat-outline text-xl" aria-hidden="true" />
      <div class="flex-1">
        <RouterLink
          v-if="currentTalkId" :to="`/talk/${currentTalkId}`"
          class="transition-colors hover:text-primary"
        >
          {{ sentence }}
        </RouterLink>
        <template v-else>
          {{ sentence }}
        </template>
      </div>
      <button
        v-if="!reducedMotion"
        type="button"
        class="shrink-0 px-1 text-xl color-muted transition-colors hover:text-primary"
        :aria-label="paused ? '继续轮播说说' : '暂停轮播说说'"
        :aria-pressed="paused"
        data-carousel-pause
        @click="paused = !paused"
      >
        <span :class="paused ? 'i-mdi:play-circle-outline' : 'i-mdi:pause-circle-outline'" aria-hidden="true" />
      </button>
      <RouterLink to="/talks" class="animate-arrow i-mdi-chevron-double-right text-2xl" aria-label="查看全部说说" title="查看全部说说" />
    </div>
  </div>
</template>

<style scoped>
.animate-arrow {
  animation: 1s passing infinite;
}

/* 左 -> 右 闪的特效 */
@keyframes passing {
  0% { transform: translateX(-50%); opacity: 0; }
  50% { transform: translateX(0); opacity: 1; }
  100% { transform: translateX(50%); opacity: 0; }
}
</style>
