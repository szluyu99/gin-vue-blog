<script setup>
import { useEventListener, useWindowScroll, useWindowSize } from '@vueuse/core'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import { useAppStore, useUserStore } from '@/store'
import {
  clampPos,
  greeting,
  isLateNight,
  lineForEvent,
  loadPos,
  PET_HIDDEN_KEY,
  PET_POS_KEY,
  petBus,
  petEmit,
  randomLine,
} from '@/utils/pet'
import PetCat from './PetCat.vue'
import PetGirl from './PetGirl.vue'
import PetLive2D from './PetLive2D.vue'

/*
桌宠: 固定在左下角(右下角是悬浮工具条), 可拖动、可隐藏。
- 后台「网站设置 → 其他设置 → 桌宠」可关闭(is_desk_pet = "false")
- 隐藏 / 位置存在 localStorage, 只影响当前浏览器
- 窄屏默认收起成一个小按钮, 不挡内容
- 皮肤按 desk_pet_skin 选(girl / cat / live2d), 未知值退回 girl
  speak 可选, 用来给这个形象的台词加点口癖; size 可选, 默认 112x140
- live2d 的模型地址取 live2d_model; 没配或加载失败时退回 girl, 桌宠不会消失
*/
const DEFAULT_SIZE = { w: 112, h: 140 }
const LIVE2D_SIZE = { w: 160, h: 220 }
const SKINS = {
  girl: { component: PetGirl },
  cat: { component: PetCat, speak: text => `${text.replace(/[～~！!。]+$/, '')} 喵～` },
  live2d: {
    component: PetLive2D,
    size: LIVE2D_SIZE,
    props: config => ({ modelUrl: config?.live2d_model ?? '', width: LIVE2D_SIZE.w, height: LIVE2D_SIZE.h }),
  },
}
const BUBBLE_MS = 6000
const IDLE_MS = 60_000
const DEFAULT_POS = { x: 16, y: 16 }

const appStore = useAppStore()
const userStore = useUserStore()
const route = useRoute()

const enabled = computed(() => appStore.blogConfig?.is_desk_pet !== 'false')
const skinFailed = ref(false)
const skin = computed(() => {
  const chosen = SKINS[appStore.blogConfig?.desk_pet_skin] ?? SKINS.girl
  return skinFailed.value && chosen !== SKINS.girl ? SKINS.girl : chosen
})
const petSize = computed(() => skin.value.size ?? DEFAULT_SIZE)
const skinProps = computed(() => skin.value.props?.(appStore.blogConfig) ?? {})
// 后台换了皮肤就重新试一次
watch(() => appStore.blogConfig?.desk_pet_skin, () => (skinFailed.value = false))
function onSkinError() {
  skinFailed.value = true
}

function initialHidden() {
  const saved = localStorage.getItem(PET_HIDDEN_KEY)
  if (saved !== null)
    return saved === '1'
  // 手机上默认收起: 屏幕本来就窄, 再站一个小人会挡住正文
  return window.innerWidth < 1024
}
const hidden = ref(initialHidden())

const mood = ref('idle')
const text = ref('')
const asleep = ref(false)
let bubbleTimer = null
// 已经说过话(比如文章页一进来就报了阅读时长)就不再打招呼, 免得把有用的话盖掉
let spoke = false

function restingMood() {
  return isLateNight(new Date().getHours()) ? 'sleepy' : 'idle'
}

function say(line) {
  if (!line || hidden.value)
    return
  spoke = true
  mood.value = line.mood
  text.value = skin.value.speak ? skin.value.speak(line.text) : line.text
  clearTimeout(bubbleTimer)
  bubbleTimer = setTimeout(() => {
    text.value = ''
    if (!asleep.value)
      mood.value = restingMood()
  }, BUBBLE_MS)
}

// 页面发来的事件(文章阅读时长、点赞……)
watch(() => petBus.event, (event) => {
  wake()
  say(lineForEvent(event, new Date().getHours()))
})

// 一分钟没动静就打瞌睡, 再有操作时醒过来打个招呼
let lastActive = Date.now()
let idleTimer = null
function wake() {
  lastActive = Date.now()
  if (asleep.value) {
    asleep.value = false
    say({ text: '啊，你回来啦！', mood: 'happy' })
  }
}
function checkIdle() {
  if (!asleep.value && Date.now() - lastActive >= IDLE_MS) {
    asleep.value = true
    clearTimeout(bubbleTimer)
    text.value = ''
    mood.value = 'sleepy'
  }
}
for (const name of ['pointerdown', 'keydown', 'scroll'])
  useEventListener(window, name, wake, { passive: true })

// 读到文末: 每篇文章只夸一次
const { y } = useWindowScroll()
const finished = new Set()
watch(y, () => {
  if (route?.name !== 'Article' || finished.has(route.path))
    return
  const doc = document.documentElement
  // 页面要足够长才算「读完」, 否则一进来就触发
  if (doc.scrollHeight > window.innerHeight * 2 && y.value + window.innerHeight >= doc.scrollHeight - 400) {
    finished.add(route.path)
    petEmit('finish')
  }
})

// 位置: 离左下角的距离
const pos = ref(DEFAULT_POS)
const { width: vw, height: vh } = useWindowSize()
function fit(p) {
  return clampPos(p, { w: vw.value, h: vh.value }, petSize.value)
}
watch([vw, vh, petSize], () => (pos.value = fit(pos.value)))

let drag = null
function onPointerDown(e) {
  if (e.button !== undefined && e.button !== 0)
    return
  drag = { sx: e.clientX, sy: e.clientY, ox: pos.value.x, oy: pos.value.y, moved: false }
  e.currentTarget.setPointerCapture?.(e.pointerId)
}
function onPointerMove(e) {
  if (!drag)
    return
  const dx = e.clientX - drag.sx
  const dy = e.clientY - drag.sy
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4)
    return
  drag.moved = true
  // y 是离底部的距离, 鼠标往下拖要变小
  pos.value = fit({ x: drag.ox + dx, y: drag.oy - dy })
}
function onPointerUp() {
  if (!drag)
    return
  const moved = drag.moved
  drag = null
  if (moved)
    localStorage.setItem(PET_POS_KEY, JSON.stringify(pos.value))
  else
    poke()
}

// 点一下: 随机说一句
function poke() {
  wake()
  say(randomLine())
}

function hide() {
  hidden.value = true
  text.value = ''
  localStorage.setItem(PET_HIDDEN_KEY, '1')
}
function show() {
  hidden.value = false
  localStorage.setItem(PET_HIDDEN_KEY, '0')
  say({ text: '我回来啦～', mood: 'happy' })
}

const style = computed(() => ({ left: `${pos.value.x}px`, bottom: `${pos.value.y}px` }))

let greetTimer = null
onMounted(() => {
  pos.value = fit(loadPos() ?? DEFAULT_POS)
  mood.value = restingMood()
  idleTimer = setInterval(checkIdle, 5000)
  // 等首屏和用户信息回来再打招呼, 能带上昵称
  greetTimer = setTimeout(() => {
    if (!spoke)
      say(greeting(new Date().getHours(), userStore.nickname))
  }, 1500)
})
onBeforeUnmount(() => {
  clearTimeout(bubbleTimer)
  clearTimeout(greetTimer)
  clearInterval(idleTimer)
})

defineExpose({ mood, text, hidden, asleep, pos, skinFailed, say, poke })
</script>

<template>
  <div v-if="enabled" class="desk-pet fixed z-20 select-none print:hidden" :style="style">
    <template v-if="!hidden">
      <Transition name="pet-bubble">
        <div
          v-if="text"
          class="pet-bubble absolute bottom-full left-0 mb-2 w-max rounded-xl bg-surface px-3 py-2 text-sm text-main leading-relaxed shadow-md ring-1 ring-line"
          role="status"
          aria-live="polite"
        >
          {{ text }}
        </div>
      </Transition>
      <button
        type="button"
        class="pet-close absolute right-0 top-0 z-1 h-6 w-6 flex cursor-pointer items-center justify-center rounded-full border-none bg-surface text-muted shadow ring-1 ring-line"
        aria-label="隐藏桌宠"
        title="隐藏桌宠"
        @click.stop="hide"
      >
        <span class="i-mdi:close block h-4 w-4" />
      </button>
      <div
        class="pet-body cursor-grab touch-none active:cursor-grabbing"
        :style="{ width: `${petSize.w}px`, height: `${petSize.h}px` }"
        role="button"
        tabindex="0"
        aria-label="桌宠：点一下和它说话，按住可以拖动"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @keydown.enter.prevent="poke"
        @keydown.space.prevent="poke"
      >
        <component :is="skin.component" :mood="mood" v-bind="skinProps" @error="onSkinError" />
      </div>
    </template>
    <button
      v-else
      type="button"
      class="pet-summon h-10 w-10 flex cursor-pointer items-center justify-center rounded-full border-none bg-primary text-on-primary shadow-md"
      aria-label="叫出桌宠"
      title="叫出桌宠"
      @click="show"
    >
      <span class="i-mdi:paw block h-5 w-5" />
    </button>
  </div>
</template>

<style scoped>
.pet-close {
  opacity: 0;
  transition: opacity 0.2s ease;
}

.desk-pet:hover .pet-close,
.pet-close:focus-visible {
  opacity: 1;
}

/* 触屏没有 hover, 关闭按钮常显 */
@media (hover: none) {
  .pet-close {
    opacity: 1;
  }
}

.pet-bubble {
  max-width: 220px;
}

.pet-bubble-enter-active,
.pet-bubble-leave-active {
  transition: opacity 0.25s ease, transform 0.25s ease;
}

.pet-bubble-enter-from,
.pet-bubble-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

@media (prefers-reduced-motion: reduce) {
  .pet-bubble-enter-active,
  .pet-bubble-leave-active {
    transition: none;
  }
}
</style>
