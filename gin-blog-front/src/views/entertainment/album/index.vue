<script setup>
import dayjs from 'dayjs'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { convertImgUrl, imageUrl } from '@/utils'
import { copyText } from '@/utils/clipboard'
import { focusFirstWithin, trapTabKey } from '@/utils/focus-trap'
import { latestOnly } from '@/utils/latest'
import { absoluteUrl, setPageMeta } from '@/utils/meta'
import { prefersReducedMotion, scrollBehavior } from '@/utils/motion'
import { shouldSkipPrefetch } from '@/utils/network'

const PAGE_SIZE = 12
const route = useRoute()
const router = useRouter()
// 页码写进地址栏: 刷新、分享、从大图退出后都能回到原来那一页
const current = usePageQuery()

// 合集筛选: 0 表示全部。合集 id 也写进地址, 刷新 / 分享后仍停在同一个合集
const collections = ref([])
const collection = ref(0)
const visibleCollections = computed(() => collections.value.filter(c => c.count > 0))

const loading = ref(true)
const loadError = ref(false)
const photos = ref([])
const total = ref(0)
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))
// 快速翻页时只认最后一次请求
const latest = latestOnly()

// 地址里的 collection 只有在合集列表里存在时才认, 手改地址不会一直空着
function parseCollection(value, list = collections.value) {
  const id = Number.parseInt(value, 10)
  if (!Number.isInteger(id) || id <= 0) {
    return 0
  }
  return list.some(c => c.id === id) ? id : 0
}

async function getAlbum() {
  const isLatest = latest()
  loading.value = true
  // loadError 留到成功再清: 重试时先清会让上一页内容顶着新页码出现
  try {
    const resp = await api.getAlbum({
      page_num: current.value,
      page_size: PAGE_SIZE,
      ...(collection.value > 0 ? { collection_id: collection.value } : {}),
    })
    if (!isLatest()) {
      return
    }
    loadError.value = false
    photos.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
    // 地址里的页码超过总页数 (手改地址 / 照片被移出): 回到最后一页
    const last = clampPage(current.value, total.value, PAGE_SIZE)
    if (last !== current.value) {
      current.value = last
    }
  }
  catch (err) {
    console.error(err)
    if (isLatest()) {
      loadError.value = true
    }
  }
  finally {
    if (isLatest()) {
      loading.value = false
    }
  }
}

function selectCollection(id) {
  if (id === collection.value) {
    return
  }
  collection.value = id
  // 切合集回到第 1 页; 页码和合集写在同一个地址里
  current.value = 1
  router.replace({
    query: {
      ...route.query,
      collection: id > 0 ? String(id) : undefined,
      page: undefined,
    },
  })
}

// 合集或页码变化都重新拉; 两个值同时改时 Vue 会把回调合并成一次
watch([current, collection], ([, nextCollection], [, prevCollection]) => {
  // 换合集时先清空旧照片: 慢网络下标签已经切了, 网格还挂着上一个合集的照片,
  // 看起来像筛选没生效, 还可能点开不属于当前合集的图
  if (nextCollection !== prevCollection) {
    photos.value = []
    total.value = 0
    loadError.value = false
  }
  getAlbum()
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
})

// 浏览器后退 / 前进改变地址里的合集时同步回来
watch(() => route.query.collection, (value) => {
  const id = parseCollection(value)
  if (id !== collection.value) {
    collection.value = id
  }
})

// 分享 / 收藏的是某个合集时, 标题和分享卡片跟着合集走 (「相册 - 旅行」+ 第一张照片),
// 而不是所有合集都叫「相册」; 切回全部时恢复通用标题
watch([collection, collections, () => photos.value[0]?.url], () => {
  // robots 要带上路由里的 noindex: 照片页本来就不该被收录, setPageMeta 不传会把它删掉
  const robots = route.meta?.robots ?? ''
  const selected = collections.value.find(item => item.id === collection.value)
  if (!selected) {
    setPageMeta({ title: '相册', description: route.meta?.description ?? '', robots })
    return
  }
  setPageMeta({
    title: `相册 - ${selected.name}`,
    description: `${selected.name} 合集里的照片`,
    image: photos.value[0]?.url ? imageUrl(photos.value[0].url, 1280) : '',
    robots,
  })
}, { immediate: true })

async function loadCollections() {
  try {
    const resp = await api.getAlbumCollections()
    collections.value = resp.data ?? []
  }
  catch (err) {
    // 合集拉不到不影响看图: 只显示「全部」, 照片照常加载
    console.error(err)
  }
}

onMounted(async () => {
  await loadCollections()
  const wanted = parseCollection(route.query.collection)
  if (wanted > 0 && wanted !== collection.value) {
    // 触发上面的 watch 去加载, 避免同一份数据请求两次
    collection.value = wanted
  }
  else {
    getAlbum()
  }
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  unlockScroll()
})

/*
大图预览

点缩略图打开, 左右箭头 / 键盘方向键切换, Esc 或点遮罩关闭。
打开时锁住页面滚动, 否则手机上滑大图会带着背后的列表一起滚。
*/
const viewerIndex = ref(-1)
const viewerPhoto = computed(() => photos.value[viewerIndex.value] ?? null)

// 预取前后两张原图: 左右滑动 / 方向键切换时少一次等待。
// 只在打开大图时预取, 最多两个请求, 不增加列表页流量。
watch(viewerPhoto, (photo) => {
  if (!photo || photos.value.length < 2 || shouldSkipPrefetch()) {
    return
  }
  for (const delta of [1, -1]) {
    const next = photos.value[(viewerIndex.value + delta + photos.value.length) % photos.value.length]
    if (next?.url) {
      new Image().src = imageUrl(next.url, 1600)
    }
  }
})
// 打开大图时把焦点移进弹层, 关闭后还给原来那张缩略图:
// 否则键盘用户打开后按 Tab, 焦点还在背后页面的链接上走, 完全看不到
const viewerRef = ref(null)
let lastFocused = null

function lockScroll() {
  document.body.style.overflow = 'hidden'
}

function unlockScroll() {
  document.body.style.overflow = ''
}

function openViewer(index) {
  resetViewerZoom()
  viewerIndex.value = index
  lastFocused = document.activeElement
  lockScroll()
  // 和正文图片放大层共用焦点工具: 焦点放到弹层里第一个可聚焦元素(关闭按钮)
  nextTick(() => focusFirstWithin(viewerRef.value))
}

// 相册不止一张时, 随机抽一张打开大图
function openRandomPhoto() {
  if (photos.value.length < 2) {
    return
  }
  openViewer(Math.floor(Math.random() * photos.value.length))
}

function closeViewer() {
  resetViewerZoom()
  viewerIndex.value = -1
  unlockScroll()
  // 打开大图的那张缩略图可能已经随翻页消失, 还在文档里才还焦点
  if (lastFocused?.isConnected) {
    lastFocused.focus()
  }
  lastFocused = null
}

function step(delta) {
  if (viewerIndex.value < 0 || !photos.value.length) {
    return
  }
  resetViewerZoom()
  // 首尾循环: 最后一张再按右键回到第一张
  viewerIndex.value = (viewerIndex.value + delta + photos.value.length) % photos.value.length
}

/*
触屏左右滑动切图: 手机上箭头按钮 44px 的热区还是偏小, 单手握持时直接滑更顺手。
只处理 touch 指针 (鼠标拖拽不参与, 桌面用键盘 / 箭头);
横向移动超过 50px 且明显大于纵向才切, 防止轻微手抖就翻页。
滑完松手时浏览器还会补一个 click, 落在遮罩上会误关大图, 用 swipeMoved 挡掉。
*/
let swipeStartX = null
let swipeStartY = null
let swipeMoved = false

// 向下拖动关闭: 和正文图片放大层同一套手势, 拖动时图片跟手并变淡
const dragY = ref(0)
let verticalDrag = false

/*
缩放与平移: 相册同样是手机上的主要浏览入口, 双指捏合 / 双击 / 右上角按钮
放大到 3 倍, 放大后单指平移; 放大状态下不触发下滑关闭和左右切图。
相机胶卷式的操作预期, 和正文图片保持一致。
*/
const MAX_SCALE = 3
const scale = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)
const activeTouches = new Map()
let pinchStartDistance = 0
let pinchStartScale = 1
// 桌面滚轮放大后, 鼠标按住图片拖动也能看边缘
let mousePanning = false
let panStartX = 0
let panStartY = 0
let panBaseX = 0
let panBaseY = 0
let lastTapAt = 0
let lastTapX = 0
let lastTapY = 0

function resetViewerZoom() {
  scale.value = 1
  offsetX.value = 0
  offsetY.value = 0
  activeTouches.clear()
  pinchStartDistance = 0
}

function clampOffsets() {
  const maxX = window.innerWidth * (scale.value - 1) / 2
  const maxY = window.innerHeight * (scale.value - 1) / 2
  offsetX.value = Math.min(maxX, Math.max(-maxX, offsetX.value))
  offsetY.value = Math.min(maxY, Math.max(-maxY, offsetY.value))
}

function toggleViewerZoom() {
  if (scale.value > 1) {
    resetViewerZoom()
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
    resetViewerZoom()
    return
  }
  scale.value = Math.min(MAX_SCALE, next)
  clampOffsets()
}

// 桌面滚轮缩放: 页面锁了滚动, 滚轮只调图片大小, 1~3 倍
function onViewerWheel(event) {
  if (!viewerPhoto.value) {
    return
  }
  zoomStep(event.deltaY < 0 ? 0.2 : -0.2)
}

function touchDistance() {
  const points = [...activeTouches.values()]
  if (points.length < 2) {
    return 0
  }
  return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
}

const viewerImgStyle = computed(() => {
  if (scale.value === 1 && !offsetX.value && !offsetY.value) {
    return dragY.value
      ? {
          opacity: String(Math.max(0.4, 1 - dragY.value / 400)),
          transform: `translateY(${dragY.value}px)`,
        }
      : null
  }
  return {
    transform: `translate3d(${offsetX.value}px, ${offsetY.value}px, 0) scale(${scale.value})`,
    // 系统开了减少动效时直接跳到新大小, 缩放过渡也一起去掉
    transition: prefersReducedMotion() ? 'none' : 'transform 0.18s ease-out',
  }
})

function onViewerPointerDown(event) {
  swipeMoved = false
  dragY.value = 0
  verticalDrag = false
  // 鼠标: 只有放大后按住图片才进入平移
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
  swipeStartX = event.clientX
  swipeStartY = event.clientY
  if (activeTouches.size === 2) {
    pinchStartDistance = touchDistance()
    pinchStartScale = scale.value
    return
  }
  panStartX = event.clientX
  panStartY = event.clientY
  panBaseX = offsetX.value
  panBaseY = offsetY.value
}

function onViewerPointerMove(event) {
  if (mousePanning) {
    offsetX.value = panBaseX + event.clientX - panStartX
    offsetY.value = panBaseY + event.clientY - panStartY
    clampOffsets()
    return
  }
  if (event.pointerType === 'touch' && activeTouches.has(event.pointerId)) {
    activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }
  if (activeTouches.size >= 2 && pinchStartDistance > 0) {
    const next = pinchStartScale * touchDistance() / pinchStartDistance
    scale.value = Math.min(MAX_SCALE, Math.max(1, next))
    if (scale.value > 1) {
      clampOffsets()
    }
    return
  }
  if (swipeStartY === null) {
    return
  }
  if (scale.value > 1) {
    offsetX.value = panBaseX + event.clientX - panStartX
    offsetY.value = panBaseY + event.clientY - panStartY
    clampOffsets()
    swipeMoved = true
    return
  }
  const dx = event.clientX - swipeStartX
  const dy = event.clientY - swipeStartY
  // 先等纵向位移明确大于横向才进入向下拖动, 否则交给左右切图
  if (!verticalDrag) {
    if (Math.abs(dy) < 10 || Math.abs(dy) <= Math.abs(dx)) {
      return
    }
    verticalDrag = true
  }
  dragY.value = Math.max(0, dy)
}

function onViewerPointerUp(event) {
  if (mousePanning) {
    mousePanning = false
    return
  }
  const wasPinching = activeTouches.size >= 2
  activeTouches.delete(event.pointerId)
  if (wasPinching) {
    pinchStartDistance = 0
    if (scale.value < 1.05) {
      resetViewerZoom()
    }
    swipeStartX = null
    swipeStartY = null
    return
  }
  if (swipeStartX === null) {
    return
  }
  const dx = event.clientX - swipeStartX
  const dy = event.clientY - swipeStartY
  swipeStartX = null
  swipeStartY = null

  if (verticalDrag) {
    verticalDrag = false
    swipeMoved = true
    const distance = dragY.value
    dragY.value = 0
    // 向下拖过 110px 关闭, 否则弹回
    if (distance > 110) {
      closeViewer()
    }
    return
  }

  // 双击放大 / 还原
  if (event.pointerType === 'touch' && Math.abs(dx) < 12 && Math.abs(dy) < 12) {
    const now = Date.now()
    if (now - lastTapAt < 300 && Math.hypot(event.clientX - lastTapX, event.clientY - lastTapY) < 40) {
      lastTapAt = 0
      swipeMoved = true
      toggleViewerZoom()
      return
    }
    lastTapAt = now
    lastTapX = event.clientX
    lastTapY = event.clientY
  }
  if (scale.value > 1) {
    swipeMoved = true
    return
  }

  if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy)) {
    return
  }
  swipeMoved = true
  // 手指左滑 (dx < 0) 看下一张, 右滑看上一张
  step(dx < 0 ? 1 : -1)
}

function resetSwipe() {
  swipeStartX = null
  swipeStartY = null
  verticalDrag = false
  dragY.value = 0
  activeTouches.clear()
  pinchStartDistance = 0
  mousePanning = false
}

function onBackdropClick(event) {
  if (event.target !== event.currentTarget) {
    return
  }
  if (swipeMoved) {
    swipeMoved = false
    return
  }
  closeViewer()
}

// 复制当前照片的原图地址, 不用先打开「原图」再从地址栏拷
async function copyPhotoLink() {
  if (!viewerPhoto.value) {
    return
  }
  const url = absoluteUrl(convertImgUrl(viewerPhoto.value.url))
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

// 手机支持系统分享面板时, 直接把这张照片发给别人; 不支持就退回复制链接
const canNativeShare = computed(() => typeof navigator !== 'undefined' && typeof navigator.share === 'function')

async function sharePhoto() {
  if (!viewerPhoto.value) {
    return
  }
  const url = absoluteUrl(convertImgUrl(viewerPhoto.value.url))
  if (!url) {
    return
  }
  if (canNativeShare.value) {
    try {
      await navigator.share({ title: viewerPhoto.value.caption || '相册照片', url })
      return
    }
    catch (err) {
      // 用户主动取消不算失败, 也不要再弹复制提示
      if (err?.name === 'AbortError') {
        return
      }
      console.error(err)
    }
  }
  await copyPhotoLink()
}

function onKeydown(event) {
  if (viewerIndex.value < 0) {
    return
  }
  if (event.key === 'Tab') {
    // 大图是模态弹层: Tab 只在层内循环, 不能跑到背后看不见的页面上
    trapTabKey(event, viewerRef.value)
    return
  }
  if (event.key === 'Escape') {
    closeViewer()
    return
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    step(-1)
    return
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    step(1)
    return
  }
  if (event.key === '+' || event.key === '=') {
    event.preventDefault()
    zoomStep(0.2)
    return
  }
  if (event.key === '-' || event.key === '_') {
    event.preventDefault()
    zoomStep(-0.2)
  }
}
</script>

<template>
  <BannerPage
    :loading="loading && !photos.length"
    title="相册"
    label="album"
  >
    <LoadFailed
      v-if="loadError"
      title="相册没加载出来"
      :loading="loading"
      @retry="getAlbum"
    />
    <template v-else>
      <UEmpty
        v-if="!loading && !photos.length"
        icon="i-mdi:image-multiple-outline"
        :title="collection > 0 ? '这个合集还没有照片' : '还没有照片'"
        :description="collection > 0 ? '换个合集看看，或者先看全部照片' : '博主还没往相册里放照片，先去逛逛文章吧'"
      />
      <template v-else>
        <!-- 合集筛选: 空合集不显示, 免得点进去只有一块空白 -->
        <div
          v-if="visibleCollections.length"
          class="mb-5 flex flex-wrap justify-center gap-2"
          role="tablist"
          aria-label="相册合集"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="collection === 0"
            class="rounded-full px-3 py-1 text-sm transition-colors"
            :class="collection === 0 ? 'bg-primary text-on-primary' : 'bg-surface-soft color-muted hover:text-primary'"
            @click="selectCollection(0)"
          >
            全部
          </button>
          <button
            v-for="item in visibleCollections"
            :key="item.id"
            type="button"
            role="tab"
            :aria-selected="collection === item.id"
            class="rounded-full px-3 py-1 text-sm transition-colors"
            :class="collection === item.id ? 'bg-primary text-on-primary' : 'bg-surface-soft color-muted hover:text-primary'"
            @click="selectCollection(item.id)"
          >
            {{ item.name }}
            <span class="text-xs opacity-70">{{ item.count }}</span>
          </button>
        </div>
        <!-- 全部视图下先给合集卡片: 有封面的合集像一本作品集, 点进去只看这个合集 -->
        <div
          v-if="collection === 0 && visibleCollections.length"
          class="grid grid-cols-2 mb-6 gap-4 lg:grid-cols-4 sm:grid-cols-3"
        >
          <button
            v-for="item in visibleCollections"
            :key="item.id"
            type="button"
            data-collection-card
            class="group relative aspect-[4/3] overflow-hidden border-0 rounded-xl bg-surface-soft p-0 text-left shadow-sm transition-300 hover:shadow-md"
            :aria-label="`查看合集 ${item.name}`"
            @click="selectCollection(item.id)"
          >
            <img
              v-if="item.cover_url"
              :src="imageUrl(item.cover_url, 640)"
              :alt="item.name"
              class="h-full w-full object-cover transition-500 group-hover:scale-105"
              loading="lazy"
            >
            <span class="absolute inset-0 from-black/65 via-black/10 to-transparent bg-gradient-to-t" aria-hidden="true" />
            <span class="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-3 text-white">
              <span class="truncate font-medium">{{ item.name }}</span>
              <span class="shrink-0 text-xs opacity-80">{{ item.count }} 张</span>
            </span>
          </button>
        </div>
        <div class="grid grid-cols-2 gap-4 lg:grid-cols-4 sm:grid-cols-3">
          <button
            v-for="(photo, idx) of photos"
            :key="photo.id"
            type="button"
            class="card-enter group overflow-hidden border-0 rounded-xl bg-surface-soft p-0 text-left shadow-sm transition-300 hover:shadow-md"
            :style="{ '--i': idx }"
            data-photo-thumb
            @click="openViewer(idx)"
          >
            <span class="block aspect-square w-full overflow-hidden">
              <img
                :src="imageUrl(photo.url, 640)"
                :alt="photo.caption || '相册照片'"
                class="h-full w-full object-cover transition-500 group-hover:scale-105"
                loading="lazy"
              >
            </span>
            <span v-if="photo.caption" class="block truncate px-3 py-2 text-sm">
              {{ photo.caption }}
            </span>
          </button>
        </div>

        <!-- 不知道从哪张看起时随机抽一张; 放在网格后面, 不抢缩略图的位置 -->
        <div v-if="photos.length > 1" class="mt-5 flex justify-center">
          <button
            type="button"
            class="flex items-center gap-1 border border-line rounded-full px-3 py-1 text-sm color-muted transition-colors hover:text-primary"
            @click="openRandomPhoto"
          >
            <span class="i-mdi:dice-multiple-outline" aria-hidden="true" />
            随机一张
          </button>
        </div>

        <div v-if="pageCount > 1" class="mt-8 flex justify-center">
          <UPagination
            :page="current"
            :page-count="pageCount"
            @update:page="current = $event"
          />
        </div>
      </template>
    </template>

    <!-- 大图预览: 遮罩点击关闭, 图片本身不拦截 -->
    <Teleport to="body">
      <div
        v-if="viewerPhoto"
        ref="viewerRef"
        class="fixed inset-0 z-50 flex flex-col touch-none items-center justify-center gap-4 bg-black/85 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="查看大图"
        @pointerdown="onViewerPointerDown"
        @pointermove="onViewerPointerMove"
        @pointerup="onViewerPointerUp"
        @pointercancel="resetSwipe"
        @wheel.prevent="onViewerWheel"
        @click="onBackdropClick"
      >
        <!-- 关闭按钮放在最前面: 打开大图时焦点落在它上面 -->
        <div class="absolute right-4 top-4 flex flex-row-reverse items-center gap-2">
          <button
            type="button"
            class="viewer-btn"
            aria-label="关闭"
            @click="closeViewer"
          >
            <span class="i-mdi:close text-2xl" />
          </button>
          <button
            type="button"
            class="viewer-btn"
            :aria-label="scale > 1 ? '还原图片大小' : '放大图片'"
            :title="scale > 1 ? '还原' : '放大'"
            @click="toggleViewerZoom"
          >
            <span :class="scale > 1 ? 'i-mdi:magnify-minus-outline' : 'i-mdi:magnify-plus-outline'" class="text-xl" aria-hidden="true" />
          </button>
          <span v-if="scale > 1" class="px-1 text-xs text-white/80 tabular-nums" aria-live="polite">
            {{ Math.round(scale * 100) }}%
          </span>
          <button
            v-if="canNativeShare"
            type="button"
            class="viewer-btn"
            aria-label="分享照片"
            @click.stop="sharePhoto"
          >
            <span class="i-mdi:share-variant text-xl" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="viewer-btn"
            aria-label="复制图片链接"
            @click.stop="copyPhotoLink"
          >
            <span class="i-mdi:link-variant text-xl" aria-hidden="true" />
          </button>
        </div>
        <!--
          看原图: 弹层里给的是 1600 宽的缩略图, 手机上放大后细节糊;
          给一个新窗口打开原图的入口, 想保存的话右键 / 长按即可。
          放在关闭按钮之后, 打开大图时焦点仍然先落在「关闭」上。
        -->
        <a
          :href="convertImgUrl(viewerPhoto.url)"
          target="_blank"
          rel="noopener noreferrer"
          class="viewer-btn viewer-link absolute left-4 top-4"
          aria-label="在新窗口查看原图"
        >
          <span class="i-mdi:open-in-new text-lg" aria-hidden="true" />
          原图
        </a>
        <img
          :src="imageUrl(viewerPhoto.url, 1600)"
          :alt="viewerPhoto.caption || '相册照片'"
          class="max-h-[78vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
          :class="scale > 1 ? 'cursor-grab' : ''"
          :style="viewerImgStyle"
          draggable="false"
          @dblclick.stop="toggleViewerZoom"
        >
        <p v-if="viewerPhoto.caption" class="max-w-[92vw] truncate text-center text-white/90">
          {{ viewerPhoto.caption }}
        </p>
        <!-- 相册里很多是回顾旧照片, 看大图时顺手给出拍摄 / 上传日期 -->
        <p v-if="viewerPhoto.created_at" class="text-xs text-white/60 tabular-nums">
          {{ dayjs(viewerPhoto.created_at).format('YYYY-MM-DD') }}
        </p>
        <div class="flex items-center gap-4">
          <button type="button" class="viewer-btn" aria-label="上一张" @click="step(-1)">
            <span class="i-mdi:chevron-left text-2xl" />
          </button>
          <span class="text-sm text-white/70">
            {{ viewerIndex + 1 }} / {{ photos.length }}
          </span>
          <button type="button" class="viewer-btn" aria-label="下一张" @click="step(1)">
            <span class="i-mdi:chevron-right text-2xl" />
          </button>
        </div>
      </div>
    </Teleport>
  </BannerPage>
</template>

<style scoped>
.viewer-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.15);
  color: #fff;
  transition: background 0.2s;
}

.viewer-btn:hover {
  background: rgba(255, 255, 255, 0.3);
}

/* 「原图」是带文字的链接: 不定宽, 留出图标和文字的间距 */
.viewer-link {
  width: auto;
  gap: 4px;
  padding: 0 14px;
  font-size: 14px;
  text-decoration: none;
}
</style>
