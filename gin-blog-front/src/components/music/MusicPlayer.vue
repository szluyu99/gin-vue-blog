<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import { formatDuration, nextTrackIndex, normalizePlaylist } from '@/utils/music'
import { petEmit } from '@/utils/pet'

/*
背景音乐播放器

歌单和音频都由站长放在 public/music/ 下, 前端只读, 不依赖后端:
- 没有 playlist.json 或歌单为空时, 播放器整个不渲染
- 不自动播放: 浏览器本来就禁止, 也避免访客一进来就被声音吓到
- 首次点击才创建 audio 元素, 不点音乐的人不产生额外请求

位置在底部中间: 手机端浮在底部导航上方, 桌面端贴底, 不挡左右两侧的桌宠和工具条。
*/

const STORAGE_INDEX = 'gvb-music-index'
const STORAGE_VOLUME = 'gvb-music-volume'
const STORAGE_REPEAT = 'gvb-music-repeat'
const REPEATS = ['all', 'one', 'none']
const REPEAT_INFO = {
  all: { icon: 'i-mdi:repeat', label: '列表循环' },
  one: { icon: 'i-mdi:repeat-once', label: '单曲循环' },
  none: { icon: 'i-mdi:repeat-off', label: '播完即停' },
}

const playlist = ref([])
const index = ref(0)
const expanded = ref(false)
const playing = ref(false)
const currentTime = ref(0)
const duration = ref(0)
const volume = ref(0.7)
const repeat = ref('all')
const error = ref('')

const current = computed(() => playlist.value[index.value] ?? null)
const repeatInfo = computed(() => REPEAT_INFO[repeat.value] ?? REPEAT_INFO.all)

let audio = null
let controller = null
let disposed = false
// 每首歌只在第一次真正播放时通知桌宠一次, 暂停后继续播不重复打扰
let announced = false

function readStored(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback
  }
  catch {
    return fallback
  }
}

function writeStored(key, value) {
  try {
    localStorage.setItem(key, value)
  }
  catch {
    // 隐私模式 / 存储写满: 偏好记不住不影响播放
  }
}

function ensureAudio() {
  if (audio) {
    return audio
  }
  audio = new Audio()
  audio.preload = 'metadata'
  audio.volume = volume.value
  audio.addEventListener('timeupdate', () => {
    currentTime.value = audio.currentTime || 0
  })
  const syncDuration = () => {
    duration.value = Number.isFinite(audio.duration) ? audio.duration : 0
  }
  audio.addEventListener('loadedmetadata', syncDuration)
  audio.addEventListener('durationchange', syncDuration)
  audio.addEventListener('ended', onEnded)
  audio.addEventListener('error', () => {
    if (!disposed) {
      error.value = '这首歌暂时放不出来，试试下一首'
      playing.value = false
    }
  })
  return audio
}

// 切到当前曲目; autoplay=false 时只加载, 等用户点播放
function syncTrack(autoplay) {
  if (!current.value) {
    return
  }
  const el = ensureAudio()
  error.value = ''
  announced = false
  currentTime.value = 0
  duration.value = 0
  el.src = current.value.src
  el.load?.()
  syncMediaSession()
  if (autoplay) {
    play()
  }
  else {
    playing.value = false
  }
}

async function play() {
  if (!current.value) {
    return
  }
  const el = ensureAudio()
  try {
    await el.play()
    playing.value = true
    error.value = ''
    if (!announced) {
      announced = true
      // 桌宠听到音乐跟着开心一下 (事件总线由 utils/pet 提供)
      petEmit('music')
    }
  }
  catch {
    // 自动播放策略 / 解码失败: 按钮回到「播放」, 给一句能看懂的提示
    playing.value = false
    error.value = '浏览器没有允许播放，再点一次试试'
  }
}

function pause() {
  audio?.pause()
  playing.value = false
}

function togglePlay() {
  if (playing.value) {
    pause()
  }
  else {
    play()
  }
}

function onEnded() {
  const next = nextTrackIndex(index.value, playlist.value.length, repeat.value)
  if (next === index.value) {
    // 单曲循环: 从头再放
    if (audio) {
      audio.currentTime = 0
    }
    play()
    return
  }
  if (next < 0) {
    playing.value = false
    return
  }
  selectTrack(next, true)
}

function selectTrack(next, auto = false) {
  if (next < 0 || next === index.value || !playlist.value[next]) {
    return
  }
  const keepPlaying = playing.value || auto
  index.value = next
  writeStored(STORAGE_INDEX, String(next))
  syncTrack(false)
  if (keepPlaying) {
    play()
  }
}

// 手动上一首 / 下一首: 单曲循环下手动切歌仍然要换曲; 播完即停到边界就不动
function step(delta) {
  const length = playlist.value.length
  if (!length) {
    return
  }
  let next = index.value + delta
  if (next < 0) {
    next = repeat.value === 'none' ? 0 : length - 1
  }
  if (next >= length) {
    next = repeat.value === 'none' ? length - 1 : 0
  }
  selectTrack(next)
}

function onSeek(event) {
  const value = Number(event.target.value)
  if (!Number.isFinite(value)) {
    return
  }
  if (audio) {
    audio.currentTime = value
  }
  currentTime.value = value
}

function onVolume(event) {
  const value = Math.min(100, Math.max(0, Number(event.target.value) || 0))
  volume.value = value / 100
  if (audio) {
    audio.volume = volume.value
  }
  writeStored(STORAGE_VOLUME, String(Math.round(value)))
}

function cycleRepeat() {
  const next = REPEATS[(REPEATS.indexOf(repeat.value) + 1) % REPEATS.length]
  repeat.value = next
  writeStored(STORAGE_REPEAT, next)
}

function syncMediaSession() {
  if (!current.value || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
    return
  }
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.value.title,
      artist: current.value.artist || '站点音乐',
      album: '站点歌单',
      artwork: current.value.cover ? [{ src: current.value.cover }] : [],
    })
  }
  catch {
    // 部分浏览器不支持封面字段, 不影响播放
  }
}

function bindMediaSession() {
  if (!('mediaSession' in navigator)) {
    return
  }
  try {
    navigator.mediaSession.setActionHandler('play', () => play())
    navigator.mediaSession.setActionHandler('pause', () => pause())
    navigator.mediaSession.setActionHandler('previoustrack', () => step(-1))
    navigator.mediaSession.setActionHandler('nexttrack', () => step(1))
  }
  catch {
    // 不支持某些 action 时忽略
  }
}

onMounted(async () => {
  const savedVolume = Number.parseInt(readStored(STORAGE_VOLUME, ''), 10)
  if (Number.isFinite(savedVolume)) {
    volume.value = Math.min(100, Math.max(0, savedVolume)) / 100
  }
  const savedRepeat = readStored(STORAGE_REPEAT, 'all')
  if (REPEATS.includes(savedRepeat)) {
    repeat.value = savedRepeat
  }

  controller = new AbortController()
  try {
    const resp = await fetch(`${import.meta.env.BASE_URL}music/playlist.json`, {
      signal: controller.signal,
      cache: 'no-cache',
    })
    if (!resp.ok) {
      return
    }
    const list = normalizePlaylist(await resp.json(), import.meta.env.BASE_URL)
    if (disposed || !list.length) {
      return
    }
    playlist.value = list
    const savedIndex = Number.parseInt(readStored(STORAGE_INDEX, '0'), 10)
    index.value = Number.isInteger(savedIndex) && savedIndex >= 0 && savedIndex < list.length ? savedIndex : 0
    syncTrack(false)
    bindMediaSession()
  }
  catch (err) {
    if (err?.name !== 'AbortError') {
      console.warn('读取歌单失败', err)
    }
  }
})

onBeforeUnmount(() => {
  disposed = true
  controller?.abort()
  audio?.pause()
  audio = null
})
</script>

<template>
  <div v-if="playlist.length" class="music-player fixed z-13 print:hidden">
    <button
      v-if="!expanded"
      type="button"
      class="music-fab shadow-lg"
      :class="{ 'is-playing': playing }"
      aria-label="打开音乐播放器"
      title="音乐"
      @click="expanded = true"
    >
      <span class="i-mdi:music-note text-xl" aria-hidden="true" />
      <!-- 播放中给一个小圆点, 收起后也知道还在响 -->
      <span v-if="playing" class="music-dot" aria-hidden="true" />
    </button>

    <div
      v-else
      class="music-panel theme-card flex items-center gap-2 border border-line rounded-2xl px-3 py-2 shadow-lg md:gap-3"
      role="region"
      aria-label="音乐播放器"
    >
      <button
        type="button"
        class="music-icon-btn shrink-0"
        :aria-label="playing ? '暂停' : '播放'"
        :title="playing ? '暂停' : '播放'"
        @click="togglePlay"
      >
        <span :class="playing ? 'i-mdi:pause' : 'i-mdi:play'" class="text-2xl" aria-hidden="true" />
      </button>

      <span v-if="playing" class="music-eq shrink-0" aria-hidden="true">
        <span v-for="n in 4" :key="n" />
      </span>

      <div class="min-w-0 flex-1">
        <div class="flex items-baseline gap-2">
          <p class="truncate text-sm font-medium">
            {{ current?.title }}
          </p>
          <span v-if="current?.artist" class="hidden truncate text-xs color-muted sm:inline">{{ current.artist }}</span>
        </div>
        <div class="mt-1 flex items-center gap-2">
          <span class="text-xs color-muted tabular-nums">{{ formatDuration(currentTime) }}</span>
          <input
            class="music-range min-w-0 flex-1"
            type="range" min="0" :max="duration || 0" step="0.1" :value="currentTime"
            aria-label="播放进度"
            @input="onSeek"
          >
          <span class="text-xs color-muted tabular-nums">{{ formatDuration(duration) }}</span>
        </div>
        <p v-if="error" class="mt-0.5 truncate text-xs text-red" role="status">
          {{ error }}
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-0.5">
        <button type="button" class="music-icon-btn hidden sm:inline-flex" aria-label="上一首" title="上一首" @click="step(-1)">
          <span class="i-mdi:skip-previous text-xl" aria-hidden="true" />
        </button>
        <button type="button" class="music-icon-btn" aria-label="下一首" title="下一首" @click="step(1)">
          <span class="i-mdi:skip-next text-xl" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="music-icon-btn"
          :aria-label="`播放模式：${repeatInfo.label}`"
          :title="repeatInfo.label"
          @click="cycleRepeat"
        >
          <span :class="repeatInfo.icon" class="text-lg" aria-hidden="true" />
        </button>
        <!-- 音量只在有足够空间的宽屏出现, 手机上系统音量键更顺手 -->
        <input
          class="music-volume hidden lg:block"
          type="range" min="0" max="100" step="1" :value="Math.round(volume * 100)"
          aria-label="音量"
          @input="onVolume"
        >
        <button type="button" class="music-icon-btn" aria-label="收起播放器" title="收起" @click="expanded = false">
          <span class="i-mdi:chevron-down text-xl" aria-hidden="true" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.music-player {
  bottom: calc(0.75rem + env(safe-area-inset-bottom));
  left: 50%;
  width: max-content;
  max-width: calc(100vw - 2rem);
  transform: translateX(-50%);
}

/* 手机底部导航占 3.5rem, 播放器浮在它上面 */
@media (max-width: 1023px) {
  .music-player {
    bottom: calc(4.25rem + env(safe-area-inset-bottom));
  }
}

.music-panel {
  width: min(30rem, calc(100vw - 2rem));
}

.music-fab {
  position: relative;
  display: flex;
  width: 3rem;
  height: 3rem;
  align-items: center;
  justify-content: center;
  border-radius: 9999px;
  background: rgb(var(--c-primary));
  color: var(--c-on-primary);
}

.music-fab:hover {
  filter: brightness(1.06);
}

/* 播放时给按钮一圈缓慢扩散的光环, 收起后也能看出还在响 */
.music-fab.is-playing::after {
  position: absolute;
  inset: -4px;
  border: 1px solid rgb(var(--c-primary) / 0.55);
  border-radius: 9999px;
  content: '';
  animation: music-halo 2.4s ease-out infinite;
}

@keyframes music-halo {
  0% {
    opacity: 0.75;
    transform: scale(0.9);
  }

  100% {
    opacity: 0;
    transform: scale(1.35);
  }
}

/* 播放时的小频谱: 四根柱子不同相位地起伏, 纯装饰 */
.music-eq {
  display: inline-flex;
  width: 18px;
  height: 16px;
  align-items: flex-end;
  gap: 2px;
}

.music-eq span {
  width: 3px;
  height: 100%;
  border-radius: 2px;
  background: rgb(var(--c-primary));
  transform-origin: bottom;
  animation: music-eq 0.9s ease-in-out infinite;
}

.music-eq span:nth-child(2) {
  animation-delay: -0.35s;
  animation-duration: 1.1s;
  opacity: 0.75;
}

.music-eq span:nth-child(3) {
  animation-delay: -0.6s;
  animation-duration: 0.75s;
  opacity: 0.9;
}

.music-eq span:nth-child(4) {
  animation-delay: -0.15s;
  animation-duration: 1.25s;
  opacity: 0.6;
}

@keyframes music-eq {
  0%,
  100% {
    transform: scaleY(0.35);
  }

  50% {
    transform: scaleY(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .music-fab.is-playing::after,
  .music-eq span {
    animation: none;
  }

  .music-eq span {
    transform: scaleY(0.6);
  }
}

.music-dot {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: var(--c-accent);
  animation: music-pulse 1.6s ease-in-out infinite;
}

@media (prefers-reduced-motion: reduce) {
  .music-dot {
    animation: none;
  }
}

@keyframes music-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }

  50% {
    opacity: 0.45;
    transform: scale(0.8);
  }
}

.music-icon-btn {
  display: inline-flex;
  width: 2.25rem;
  height: 2.25rem;
  align-items: center;
  justify-content: center;
  border-radius: 9999px;
  transition: background-color 0.2s ease;
}

.music-icon-btn:hover {
  background: var(--c-surface-soft);
}

.music-icon-btn:focus-visible,
.music-fab:focus-visible,
.music-range:focus-visible,
.music-volume:focus-visible {
  outline: 2px solid rgb(var(--c-primary) / 0.6);
  outline-offset: 2px;
}

.music-range,
.music-volume {
  height: 1rem;
  accent-color: rgb(var(--c-primary));
}

.music-volume {
  width: 5rem;
}
</style>
