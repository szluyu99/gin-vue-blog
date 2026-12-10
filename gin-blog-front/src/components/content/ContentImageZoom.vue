<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { lockBodyScroll, unlockBodyScroll } from '@/utils/body-scroll-lock'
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
let scrollLocked = false

function lockScroll() {
  if (scrollLocked) {
    return
  }
  lockBodyScroll()
  scrollLocked = true
}

function unlockScroll() {
  if (!scrollLocked) {
    return
  }
  unlockBodyScroll()
  scrollLocked = false
}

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

/*
手机上向下拖动关闭: 大图铺满屏幕时离右上角的关闭按钮很远, 下滑最顺手。
拖动时图片跟手往下走并变淡, 超过 110px 松手关闭, 否则弹回原位。
只处理 touch 指针; 先等纵向位移明确大于横向, 避免把浏览器的左右滑返回手势
当成长图拖拽。拖完松手浏览器还会补一个 click, 落在遮罩上会提前关闭, 用
dragMoved 挡掉, 关不关由拖动距离决定。
*/
const dragY = ref(0)
let dragStartX = null
let dragStartY = null
let dragging = false
let dragMoved = false

const dragStyle = computed(() => dragY.value
  ? {
      opacity: String(Math.max(0.4, 1 - dragY.value / 400)),
      transform: `translateY(${dragY.value}px)`,
    }
  : null)

function onPointerDown(event) {
  dragMoved = false
  if (!open.value || event.pointerType !== 'touch') {
    return
  }
  dragStartX = event.clientX
  dragStartY = event.clientY
  dragging = false
}

function onPointerMove(event) {
  if (dragStartY === null) {
    return
  }
  const dy = event.clientY - dragStartY
  const dx = event.clientX - dragStartX
  if (!dragging) {
    if (Math.abs(dy) < 10 || Math.abs(dy) <= Math.abs(dx)) {
      return
    }
    dragging = true
    dragMoved = true
  }
  // 只跟向下拖: 往上拖没有对应的收起动作, 保持原位
  dragY.value = Math.max(0, dy)
}

function onPointerUp() {
  if (dragStartY === null) {
    return
  }
  const dy = dragY.value
  dragStartX = null
  dragStartY = null
  dragging = false
  dragY.value = 0
  if (dy > 110) {
    close()
  }
}

function onPointerCancel() {
  dragStartX = null
  dragStartY = null
  dragging = false
  dragY.value = 0
}

// 点遮罩关闭; 拖动松手后补发的 click 不算
function onBackdropClick(event) {
  if (event.target !== event.currentTarget) {
    return
  }
  if (dragMoved) {
    dragMoved = false
    return
  }
  close()
}

watch(open, async (val) => {
  if (val) {
    focusBeforeOpen = document.activeElement
    lockScroll()
    await nextTick()
    focusFirstWithin(dialogRef.value)
  }
  else {
    unlockScroll()
    focusBeforeOpen?.focus?.()
    focusBeforeOpen = null
  }
})

function restoreBody() {
  unlockScroll()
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
      class="fixed inset-0 z-50 flex touch-none items-center justify-center bg-black/80 p-4"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @click="onBackdropClick"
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
        :style="dragStyle"
        draggable="false"
        @click.stop
      >
    </div>
  </Teleport>
</template>
