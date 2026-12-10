<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { imageUrl } from '@/utils'
import { latestOnly } from '@/utils/latest'
import { scrollBehavior } from '@/utils/motion'

const PAGE_SIZE = 12
// 页码写进地址栏: 刷新、分享、从大图退出后都能回到原来那一页
const current = usePageQuery()
const loading = ref(true)
const loadError = ref(false)
const photos = ref([])
const total = ref(0)
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))
// 快速翻页时只认最后一次请求
const latest = latestOnly()

async function getAlbum() {
  const isLatest = latest()
  loading.value = true
  // loadError 留到成功再清: 重试时先清会让上一页内容顶着新页码出现
  try {
    const resp = await api.getAlbum({
      page_num: current.value,
      page_size: PAGE_SIZE,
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

watch(current, () => {
  getAlbum()
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
})

onMounted(() => {
  getAlbum()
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
// 打开大图时把焦点移进弹层, 关闭后还给原来那张缩略图:
// 否则键盘用户打开后按 Tab, 焦点还在背后页面的链接上走, 完全看不到
const viewerRef = ref(null)
const closeBtnRef = ref(null)
let lastFocused = null

function lockScroll() {
  document.body.style.overflow = 'hidden'
}

function unlockScroll() {
  document.body.style.overflow = ''
}

function openViewer(index) {
  viewerIndex.value = index
  lastFocused = document.activeElement
  lockScroll()
  nextTick(() => closeBtnRef.value?.focus())
}

function closeViewer() {
  viewerIndex.value = -1
  unlockScroll()
  // 打开大图的那张缩略图可能已经随翻页消失, 还在文档里才还焦点
  if (lastFocused?.isConnected) {
    lastFocused.focus()
  }
  lastFocused = null
}

// 大图是模态弹层: Tab 只在「上一张 / 下一张 / 关闭」之间循环,
// 不能跑到背后看不见的页面上
function trapFocus(event) {
  const buttons = [...(viewerRef.value?.querySelectorAll('button') ?? [])]
  if (!buttons.length) {
    return
  }
  event.preventDefault()
  const current = buttons.indexOf(document.activeElement)
  const next = event.shiftKey
    ? buttons[current <= 0 ? buttons.length - 1 : current - 1]
    : buttons[current === -1 || current === buttons.length - 1 ? 0 : current + 1]
  next.focus()
}

function step(delta) {
  if (viewerIndex.value < 0 || !photos.value.length) {
    return
  }
  // 首尾循环: 最后一张再按右键回到第一张
  viewerIndex.value = (viewerIndex.value + delta + photos.value.length) % photos.value.length
}

function onKeydown(event) {
  if (viewerIndex.value < 0) {
    return
  }
  if (event.key === 'Tab') {
    trapFocus(event)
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
        title="还没有照片"
        description="博主还没往相册里放照片，先去逛逛文章吧"
      />
      <div v-else class="grid grid-cols-2 gap-4 lg:grid-cols-4 sm:grid-cols-3">
        <button
          v-for="(photo, idx) of photos"
          :key="photo.id"
          type="button"
          class="card-enter group overflow-hidden border-0 rounded-xl bg-surface-soft p-0 text-left shadow-sm transition-300 hover:shadow-md"
          :style="{ '--i': idx }"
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

      <div v-if="pageCount > 1" class="mt-8 flex justify-center">
        <UPagination
          :page="current"
          :page-count="pageCount"
          @update:page="current = $event"
        />
      </div>
    </template>

    <!-- 大图预览: 遮罩点击关闭, 图片本身不拦截 -->
    <Teleport to="body">
      <div
        v-if="viewerPhoto"
        ref="viewerRef"
        class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/85 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="查看大图"
        @click.self="closeViewer"
      >
        <img
          :src="imageUrl(viewerPhoto.url, 1600)"
          :alt="viewerPhoto.caption || '相册照片'"
          class="max-h-[78vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
        >
        <p v-if="viewerPhoto.caption" class="max-w-[92vw] truncate text-center text-white/90">
          {{ viewerPhoto.caption }}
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
        <button
          ref="closeBtnRef"
          type="button"
          class="viewer-btn absolute right-4 top-4"
          aria-label="关闭"
          @click="closeViewer"
        >
          <span class="i-mdi:close text-2xl" />
        </button>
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
</style>
