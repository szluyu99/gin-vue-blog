<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { focusFirstWithin, trapTabKey } from '@/utils/focus-trap'

/*
正文图片放大层

文章 / 关于页里的图片被压到正文宽度, 图表和截图里的细节经常看不清。
点击(或聚焦后按回车/空格)把原图铺在遮罩上; 关闭按钮、Esc、点遮罩都能退出,
焦点在层内循环, 关闭后回到打开它的那张图。
*/

const open = ref(false)
const src = ref('')
const alt = ref('')
const dialogRef = ref(null)

let focusBeforeOpen = null
let bodyOverflowBeforeOpen = null

function show(imageSrc, imageAlt) {
  if (!imageSrc) {
    return
  }
  src.value = imageSrc
  alt.value = imageAlt ?? ''
  open.value = true
}

function close() {
  open.value = false
}

watch(open, async (val) => {
  if (val) {
    focusBeforeOpen = document.activeElement
    bodyOverflowBeforeOpen = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    await nextTick()
    focusFirstWithin(dialogRef.value)
  }
  else {
    if (bodyOverflowBeforeOpen !== null) {
      document.body.style.overflow = bodyOverflowBeforeOpen
      bodyOverflowBeforeOpen = null
    }
    focusBeforeOpen?.focus?.()
    focusBeforeOpen = null
  }
})

function restoreBody() {
  if (bodyOverflowBeforeOpen !== null) {
    document.body.style.overflow = bodyOverflowBeforeOpen
    bodyOverflowBeforeOpen = null
  }
}

// Esc 关闭, Tab 在层内循环
function onKeydown(e) {
  if (!open.value) {
    return
  }
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
  else if (e.key === 'Tab') {
    trapTabKey(e, dialogRef.value)
  }
}

onMounted(() => document.addEventListener('keydown', onKeydown))

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  restoreBody()
})

defineExpose({ show, close })
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      ref="dialogRef"
      role="dialog"
      aria-modal="true"
      aria-label="查看大图"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      @click.self="close"
    >
      <button
        type="button"
        class="absolute right-4 top-4 h-10 w-10 rounded-full bg-black/50 text-2xl text-white leading-none transition-colors hover:bg-black/70 focus:outline-none focus:ring-2 focus:ring-white/80"
        aria-label="关闭大图"
        @click="close"
      >
        <span aria-hidden="true">×</span>
      </button>
      <img
        :src="src"
        :alt="alt"
        class="max-h-[90vh] max-w-full cursor-default object-contain"
        @click.stop
      >
    </div>
  </Teleport>
</template>
