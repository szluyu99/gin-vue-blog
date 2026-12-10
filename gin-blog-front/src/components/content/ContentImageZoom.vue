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
// 正文里有多张图时存整组, 可以左右切换; 单图时为空, 只显示 src / alt
const gallery = ref([])
const galleryIndex = ref(0)
const dialogRef = ref(null)

// 单图时 current 由 src / alt 组成, 也带上预览地址(正文里已经加载好的缩略图)
const preview = ref('')
const current = computed(() => gallery.value.length
  ? gallery.value[galleryIndex.value]
  : { src: src.value, alt: alt.value, preview: preview.value })

// 原图往往比正文里的缩略图大几倍, 先用缩略图顶上, 原图下载完再换上:
// 慢网络下打开大图不会先黑一块, 也避免缩放层闪一下空白
const loadedSrc = ref('')
const displaySrc = computed(() => {
  if (loadedSrc.value === current.value.src) {
    return current.value.src
  }
  return current.value.preview || current.value.src
})
watch(current, (item) => {
  loadedSrc.value = ''
  if (!item?.preview || item.preview === item.src) {
    return
  }
  const preloader = new Image()
  preloader.onload = () => {
    // 切到别的图时旧的原图可能晚到, 不能盖掉当前这张
    if (current.value.src === item.src) {
      loadedSrc.value = item.src
    }
  }
  preloader.src = item.src
}, { immediate: true })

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

// list / index 可选: 正文多图时传入整组图片和当前下标, 单图保持原来的两参调用
function show(imageSrc, imageAlt, list = null, index = 0) {
  if (!imageSrc) {
    return
  }
  gallery.value = Array.isArray(list) && list.length > 1 ? list : []
  galleryIndex.value = gallery.value.length
    ? Math.min(Math.max(index, 0), gallery.value.length - 1)
    : 0
  // 单图也记下正文里实际渲染的缩略图地址, 打开时先显示它
  preview.value = Array.isArray(list) && list.length
    ? list[Math.min(Math.max(index, 0), list.length - 1)]?.preview ?? ''
    : ''
  src.value = imageSrc
  alt.value = imageAlt ?? ''
  open.value = true
}

function close() {
  open.value = false
}

// 首尾循环, 和相册大图一致
function step(delta) {
  if (gallery.value.length < 2) {
    return
  }
  galleryIndex.value = (galleryIndex.value + delta + gallery.value.length) % gallery.value.length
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

function onPointerUp(event) {
  if (dragStartY === null) {
    return
  }
  const dx = event.clientX - dragStartX
  const dy = event.clientY - dragStartY
  const dragDistance = dragY.value
  dragStartX = null
  dragStartY = null
  dragging = false
  dragY.value = 0
  if (dragDistance) {
    if (dragDistance > 110) {
      close()
    }
    return
  }
  // 横向滑动切图: 和相册大图一致, 位移超过 50px 且明显大于纵向才算
  if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy)) {
    return
  }
  // 滑完松手补发的 click 落在遮罩上, 不能顺手把大图关掉
  dragMoved = true
  // 手指左滑看下一张, 右滑看上一张
  step(dx < 0 ? 1 : -1)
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

// Esc 关闭, Tab 在层内循环, 多图时左右方向键翻页
function onKeydown(e) {
  if (!open.value) {
    return
  }
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
  else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    step(-1)
  }
  else if (e.key === 'ArrowRight') {
    e.preventDefault()
    step(1)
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
      class="fixed inset-0 z-50 flex flex-col touch-none items-center justify-center gap-3 bg-black/80 p-4"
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
        :src="displaySrc"
        :alt="current.alt"
        class="max-w-full cursor-default object-contain"
        :class="gallery.length > 1 ? 'max-h-[76vh]' : 'max-h-[90vh]'"
        :style="dragStyle"
        draggable="false"
        @click.stop
      >
      <!-- 多图: 左右切换, 和相册大图同一套交互 -->
      <div v-if="gallery.length > 1" class="flex items-center gap-4">
        <button
          type="button"
          class="gallery-btn"
          aria-label="上一张"
          @click="step(-1)"
        >
          <span aria-hidden="true">‹</span>
        </button>
        <span class="text-sm text-white/70">
          {{ galleryIndex + 1 }} / {{ gallery.length }}
        </span>
        <button
          type="button"
          class="gallery-btn"
          aria-label="下一张"
          @click="step(1)"
        >
          <span aria-hidden="true">›</span>
        </button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.gallery-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding-bottom: 4px;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.15);
  color: #fff;
  font-size: 28px;
  line-height: 1;
  transition: background 0.2s;
}

.gallery-btn:hover {
  background: rgba(255, 255, 255, 0.3);
}

.gallery-btn:focus-visible {
  outline: 2px solid rgb(255 255 255 / 80%);
  outline-offset: 2px;
}
</style>
