<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { lockBodyScroll, unlockBodyScroll } from '@/utils/body-scroll-lock'
import { copyText } from '@/utils/clipboard'
import { focusFirstWithin, trapTabKey } from '@/utils/focus-trap'
import { absoluteUrl } from '@/utils/meta'
import { prefersReducedMotion } from '@/utils/motion'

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

// 想单独分享 / 粘贴一张图时, 复制完整地址比让人先去「原图」再拷地址顺手
async function copyImageLink() {
  const url = absoluteUrl(current.value?.src)
  if (!url) {
    return
  }
  try {
    await copyText(url)
    window.$message?.success('图片链接已复制')
  }
  catch (err) {
    console.error(err)
    window.$message?.info('复制失败，请打开原图后手动复制地址')
  }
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

/*
缩放与平移

正文里的图表在手机上铺满宽度后字还是很小, 双指捏合 / 双击 / 右上角的放大按钮
都能把图放大到 3 倍, 放大后单指拖动平移。缩放只在当前这张图上生效,
切图或关闭时还原, 避免下一张图莫名其妙停在放大状态。
*/
const MAX_SCALE = 3
const scale = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)
let panStartX = 0
let panStartY = 0
let panBaseX = 0
let panBaseY = 0
const activeTouches = new Map()
let pinchStartDistance = 0
let pinchStartScale = 1
// 桌面滚轮放大后, 鼠标按住图片拖动也能看边缘
let mousePanning = false
let lastTapAt = 0
let lastTapX = 0
let lastTapY = 0

function resetZoom() {
  scale.value = 1
  offsetX.value = 0
  offsetY.value = 0
  activeTouches.clear()
  pinchStartDistance = 0
  mousePanning = false
}

function clampOffsets() {
  const maxX = window.innerWidth * (scale.value - 1) / 2
  const maxY = window.innerHeight * (scale.value - 1) / 2
  offsetX.value = Math.min(maxX, Math.max(-maxX, offsetX.value))
  offsetY.value = Math.min(maxY, Math.max(-maxY, offsetY.value))
}

function toggleZoom() {
  if (scale.value > 1) {
    resetZoom()
    return
  }
  scale.value = 2
  offsetX.value = 0
  offsetY.value = 0
}

// 缩放一档 0.2 倍, 滚轮和键盘 +/- 共用; 缩回 1 倍时直接还原
function zoomStep(delta) {
  const next = Math.round((scale.value + delta) * 10) / 10
  if (next <= 1) {
    resetZoom()
    return
  }
  scale.value = Math.min(MAX_SCALE, next)
  clampOffsets()
}

// 桌面滚轮缩放: 页面已经锁滚动, 滚轮只用来调图片大小, 1~3 倍
function onWheel(event) {
  if (!open.value) {
    return
  }
  zoomStep(event.deltaY < 0 ? 0.2 : -0.2)
}

// 双指距离
function touchDistance() {
  const points = [...activeTouches.values()]
  if (points.length < 2) {
    return 0
  }
  return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
}

const dragStyle = computed(() => dragY.value
  ? {
      opacity: String(Math.max(0.4, 1 - dragY.value / 400)),
      transform: `translateY(${dragY.value}px)`,
    }
  : null)
const imageStyle = computed(() => {
  if (scale.value === 1 && !offsetX.value && !offsetY.value) {
    return dragStyle.value
  }
  return {
    transform: `translate3d(${offsetX.value}px, ${offsetY.value}px, 0) scale(${scale.value})`,
    // 系统开了减少动效时直接跳到新大小, 缩放过渡也一起去掉
    transition: prefersReducedMotion() ? 'none' : 'transform 0.18s ease-out',
  }
})

function onPointerDown(event) {
  dragMoved = false
  if (!open.value) {
    return
  }
  // 鼠标: 只有放大后按住图片才进入平移, 没放大时点击照旧
  if (event.pointerType === 'mouse') {
    if (scale.value > 1 && event.button === 0 && event.target?.tagName === 'IMG') {
      mousePanning = true
      panStartX = event.clientX
      panStartY = event.clientY
      panBaseX = offsetX.value
      panBaseY = offsetY.value
      event.preventDefault()
    }
    return
  }
  if (event.pointerType !== 'touch') {
    return
  }
  activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY })
  dragStartX = event.clientX
  dragStartY = event.clientY
  dragging = false
  if (activeTouches.size === 2) {
    // 进入捏合: 取消可能已经开始的下滑关闭
    pinchStartDistance = touchDistance()
    pinchStartScale = scale.value
    dragY.value = 0
    return
  }
  panStartX = event.clientX
  panStartY = event.clientY
  panBaseX = offsetX.value
  panBaseY = offsetY.value
}

function onPointerMove(event) {
  if (mousePanning) {
    offsetX.value = panBaseX + event.clientX - panStartX
    offsetY.value = panBaseY + event.clientY - panStartY
    clampOffsets()
    return
  }
  if (event.pointerType === 'touch' && activeTouches.has(event.pointerId)) {
    activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }
  // 双指捏合缩放
  if (activeTouches.size >= 2 && pinchStartDistance > 0) {
    const next = pinchStartScale * touchDistance() / pinchStartDistance
    scale.value = Math.min(MAX_SCALE, Math.max(1, next))
    if (scale.value > 1) {
      clampOffsets()
    }
    return
  }
  if (dragStartY === null) {
    return
  }
  // 放大后单指拖动平移, 不再触发下滑关闭 / 左右切图
  if (scale.value > 1) {
    offsetX.value = panBaseX + event.clientX - panStartX
    offsetY.value = panBaseY + event.clientY - panStartY
    clampOffsets()
    dragMoved = true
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
  if (mousePanning) {
    mousePanning = false
    return
  }
  const wasPinching = activeTouches.size >= 2
  activeTouches.delete(event.pointerId)
  if (wasPinching) {
    pinchStartDistance = 0
    // 捏合结束时如果几乎没放大, 回到 1 并清零偏移
    if (scale.value < 1.05) {
      resetZoom()
    }
    dragStartY = null
    return
  }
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
  // 双击放大 / 还原: 两次轻点落在同一处, 间隔 < 300ms
  if (event.pointerType === 'touch' && Math.abs(dx) < 12 && Math.abs(dy) < 12) {
    const now = Date.now()
    if (now - lastTapAt < 300 && Math.hypot(event.clientX - lastTapX, event.clientY - lastTapY) < 40) {
      lastTapAt = 0
      dragMoved = true
      toggleZoom()
      return
    }
    lastTapAt = now
    lastTapX = event.clientX
    lastTapY = event.clientY
  }
  if (scale.value > 1) {
    // 放大状态下松手: 位置已经由 move 写好, 不切图、不关闭
    dragMoved = true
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
  activeTouches.clear()
  pinchStartDistance = 0
  mousePanning = false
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

// 切图 / 关闭时还原缩放, 下一张图不会继承上一张的放大状态
watch(galleryIndex, resetZoom)

watch(open, async (val) => {
  if (!val) {
    resetZoom()
  }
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

// Esc 关闭, Tab 在层内循环, 多图时左右方向键翻页, +/- 缩放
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
  else if (e.key === '+' || e.key === '=') {
    e.preventDefault()
    zoomStep(0.2)
  }
  else if (e.key === '-' || e.key === '_') {
    e.preventDefault()
    zoomStep(-0.2)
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
      @wheel.prevent="onWheel"
      @click="onBackdropClick"
    >
      <div class="absolute right-4 top-4 flex flex-row-reverse items-center gap-2">
        <!-- 关闭按钮放在 DOM 里靠前, 打开时焦点先落在它上面 -->
        <button
          type="button"
          class="h-10 w-10 rounded-full bg-black/50 text-2xl text-white leading-none transition-colors hover:bg-black/70 focus:outline-none focus:ring-2 focus:ring-white/80"
          aria-label="关闭大图"
          @click="close"
        >
          <span aria-hidden="true">×</span>
        </button>
        <button
          type="button"
          class="h-10 w-10 flex items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 focus:outline-none focus:ring-2 focus:ring-white/80"
          :aria-label="scale > 1 ? '还原图片大小' : '放大图片'"
          :title="scale > 1 ? '还原' : '放大'"
          @click="toggleZoom"
        >
          <span :class="scale > 1 ? 'i-mdi:magnify-minus-outline' : 'i-mdi:magnify-plus-outline'" class="text-xl" aria-hidden="true" />
        </button>
        <span v-if="scale > 1" class="px-1 text-xs text-white/80 tabular-nums" aria-live="polite">
          {{ Math.round(scale * 100) }}%
        </span>
        <button
          type="button"
          class="h-10 w-10 flex items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 focus:outline-none focus:ring-2 focus:ring-white/80"
          aria-label="复制图片链接"
          @click.stop="copyImageLink"
        >
          <span class="i-mdi:link-variant text-xl" aria-hidden="true" />
        </button>
        <!-- 弹层里最多放大 3 倍, 看细节或者想保存时给一个打开原图的出口 -->
        <a
          :href="current.src"
          target="_blank"
          rel="noopener noreferrer"
          class="h-10 flex items-center rounded-full bg-black/50 px-3 text-sm text-white transition-colors hover:bg-black/70 focus:outline-none focus:ring-2 focus:ring-white/80"
          aria-label="在新窗口查看原图"
          @click.stop
        >
          原图
        </a>
      </div>
      <img
        :src="displaySrc"
        :alt="current.alt"
        class="max-w-full object-contain"
        :class="[gallery.length > 1 ? 'max-h-[76vh]' : 'max-h-[90vh]', scale > 1 ? 'cursor-grab is-zoomed' : 'cursor-default']"
        :style="imageStyle"
        draggable="false"
        @click.stop
        @dblclick.stop="toggleZoom"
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
.is-zoomed {
  cursor: grab;
  will-change: transform;
}

@media (prefers-reduced-motion: reduce) {
  .is-zoomed {
    transition: none;
  }
}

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
