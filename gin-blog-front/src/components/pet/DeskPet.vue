<script setup>
import { useEventListener, useWindowScroll, useWindowSize } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import { useAppStore, useUserStore } from '@/store'
import {
  clampPos,
  clearPos,
  fetchHitokoto,
  greeting,
  isLateNight,
  lineForEvent,
  loadPos,
  loadSettings,
  nextSkin,
  pageLine,
  PET_SKIN_NAMES,
  petBus,
  petEmit,
  petSettings,
  randomLine,
  saveSettings,
} from '@/utils/pet'
import PetCat from './PetCat.vue'
import PetGhost from './PetGhost.vue'
import PetGirl from './PetGirl.vue'
import PetLive2D from './PetLive2D.vue'

/*
桌宠: 默认在左下角, 可拖动、可隐藏。后台「网站管理 → 桌宠」能配的都在 petSettings 里:
开关、形象、大小、默认位置、手机端表现、自定义台词、一言、是否允许访客换装。
访客自己的偏好(隐藏 / 位置 / 换装 / 静音)存在 localStorage, 只影响当前浏览器。

皮肤: component 必填; speak 给台词加口癖; size 是「中」号时的尺寸(默认 112x140);
props 给皮肤传额外参数。Live2D 没配地址或加载失败时退回 girl, 桌宠不会消失。
*/
const DEFAULT_SIZE = { w: 112, h: 140 }
const SKINS = {
  girl: { component: PetGirl },
  cat: { component: PetCat, speak: text => `${text.replace(/[～~！!。]+$/, '')} 喵～` },
  ghost: { component: PetGhost },
  live2d: {
    component: PetLive2D,
    size: { w: 160, h: 220 },
    props: (settings, size) => ({ modelUrl: settings.live2dModel, width: size.w, height: size.h }),
  },
}
const BUBBLE_MS = 6000
const IDLE_MS = 60_000
const HITOKOTO_GAP_MS = 8000
const NARROW = 1024
// 右下角有悬浮工具条, 放右边时让出这一列
const RIGHT_GAP = 72

const appStore = useAppStore()
const userStore = useUserStore()
const route = useRoute()
const { width: vw, height: vh } = useWindowSize()

const settings = computed(() => petSettings(appStore.blogConfig))
const narrow = computed(() => vw.value < NARROW)
const enabled = computed(() => settings.value.enabled && !(narrow.value && settings.value.mobile === 'hidden'))

// 形象: 访客换过装且后台允许, 就用访客选的; 不在可选范围里的一律回落
const saved = loadSettings()
const visitorSkin = ref(saved.skin ?? null)
// 加载失败的形象(目前只有 Live2D)记下来, 换装时跳过它, 免得访客点了没反应
const failedSkins = reactive(new Set())
const availableSkins = computed(() => settings.value.skins.filter(s => !failedSkins.has(s)))
const wantedSkin = computed(() => {
  const { skins, skin, visitorSkin: allowed } = settings.value
  return allowed && skins.includes(visitorSkin.value) ? visitorSkin.value : skin
})
const skinName = computed(() => (availableSkins.value.includes(wantedSkin.value) ? wantedSkin.value : availableSkins.value[0] ?? 'girl'))
// 这个形象加载失败了: 桌上放的是别的, 但访客想看的是它
const skinFailed = computed(() => failedSkins.has(wantedSkin.value))
const skin = computed(() => SKINS[skinName.value])
const petSize = computed(() => {
  const base = skin.value.size ?? DEFAULT_SIZE
  const k = settings.value.scale
  return { w: Math.round(base.w * k), h: Math.round(base.h * k) }
})
const skinProps = computed(() => skin.value.props?.(settings.value, petSize.value) ?? {})
// 模型地址改了, 之前失败的 Live2D 值得再试一次
watch(() => settings.value.live2dModel, () => failedSkins.clear())
// 只有 Live2D 会抛 error。记录失败的形象本身, 而不是事件到达时的 wantedSkin:
// 加载期间访客可能已经换到别的皮肤, 按 wantedSkin 记会把正常皮肤也拉黑
function onSkinError() {
  failedSkins.add('live2d')
}

// 手机上默认收起: 屏幕本来就窄, 再站一个小人会挡住正文
// 记一下访客是不是自己点过隐藏/叫出: 配置晚到时不能把他刚做的选择覆盖掉
const choseHidden = ref('hidden' in saved)
// 隐藏 / 叫出时把键盘焦点交给对面的元素
const petBody = ref(null)
const summonBtn = ref(null)
const hidden = ref(saved.hidden ?? (narrow.value && settings.value.mobile !== 'shown'))
// 配置是异步拉回来的: 访客没自己选过时, 跟着后台的手机端设置走
watch(() => settings.value.mobile, (mobile) => {
  if (!choseHidden.value && narrow.value)
    hidden.value = mobile !== 'shown'
})

const muted = ref(saved.muted === true)
const mood = ref('idle')
const text = ref('')
const asleep = ref(false)
let bubbleTimer = null
// 已经说过话(比如文章页一进来就报了阅读时长)就不再打招呼, 免得把有用的话盖掉
let spoke = false

function restingMood() {
  return isLateNight(new Date().getHours()) ? 'sleepy' : 'idle'
}

// 静音时只换表情, 不冒气泡
function say(line) {
  if (!line || hidden.value)
    return
  spoke = true
  mood.value = line.mood
  text.value = muted.value ? '' : (skin.value.speak ? skin.value.speak(line.text) : line.text)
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

// 位置: 离左下角的距离。访客拖过就用拖过的, 否则按后台的默认位置
function defaultPos() {
  return settings.value.side === 'right'
    ? { x: vw.value - petSize.value.w - RIGHT_GAP, y: 16 }
    : { x: 16, y: 16 }
}
const pos = ref({ x: 16, y: 16 })
// 手机底部有一条常驻导航, 桌宠不能被压在它下面
const BOTTOM_NAV_H = 56
function fit(p) {
  const next = clampPos(p, { w: vw.value, h: vh.value }, petSize.value)
  if (narrow.value) {
    next.y = Math.max(next.y, BOTTOM_NAV_H + 8)
  }
  return next
}
watch([vw, vh, petSize], () => (pos.value = fit(pos.value)))
watch(() => settings.value.side, () => {
  if (!loadPos())
    pos.value = fit(defaultPos())
})
// 靠右时气泡往左展开, 不然会伸出屏幕
const bubbleOnRight = computed(() => pos.value.x + petSize.value.w / 2 > vw.value / 2)
// 贴近顶部时气泡改到下方: 往上弹会飞出屏幕, 看不见
const bubbleBelow = computed(() => vh.value - pos.value.y - petSize.value.h < 90)

let drag = null
// 访客拖过 / 用键盘挪过之后才有「回到原位」
const hasCustomPos = ref(loadPos() !== null)
function remember() {
  hasCustomPos.value = true
  saveSettings({ pos: pos.value })
}
function onPointerDown(e) {
  // 已经有一根手指在拖了: 另一根碰到桌宠不能打断它(手机会同时上报多个 pointer)
  if (drag || (e.button !== undefined && e.button !== 0))
    return
  drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: pos.value.x, oy: pos.value.y, moved: false }
  e.currentTarget.setPointerCapture?.(e.pointerId)
}
function onPointerMove(e) {
  if (!drag || e.pointerId !== drag.id)
    return
  const dx = e.clientX - drag.sx
  const dy = e.clientY - drag.sy
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4)
    return
  drag.moved = true
  // y 是离底部的距离, 鼠标往下拖要变小
  pos.value = fit({ x: drag.ox + dx, y: drag.oy - dy })
}
function onPointerUp(e) {
  if (!drag || e.pointerId !== drag.id)
    return
  const moved = drag.moved
  drag = null
  if (moved)
    remember()
  else
    poke()
}
// 系统手势 / 长按菜单打断拖动时浏览器发 pointercancel: 停在当前位置, 但不要当成点了一下
function onPointerCancel(e) {
  if (!drag || e.pointerId !== drag.id)
    return
  const moved = drag.moved
  drag = null
  if (moved)
    remember()
}

// 键盘: 方向键挪一格, Home 回到默认位置。只响应焦点在桌宠上时的按键, 不影响页面滚动
const STEP = 16
const ARROWS = {
  ArrowUp: [0, STEP],
  ArrowDown: [0, -STEP],
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
}
function onKeydown(e) {
  if (e.key === 'Home') {
    e.preventDefault()
    resetPos()
    return
  }
  const delta = ARROWS[e.key]
  if (!delta)
    return
  e.preventDefault()
  pos.value = fit({ x: pos.value.x + delta[0], y: pos.value.y + delta[1] })
  remember()
}

function resetPos() {
  clearPos()
  hasCustomPos.value = false
  pos.value = fit(defaultPos())
  say({ text: '回到老地方啦', mood: 'happy' })
}

// 点一下: 随机说一句。开了一言时一半概率去取一句, 两次请求至少隔几秒, 取不到就说本地台词
let lastHitokoto = 0
async function poke(rand = Math.random) {
  wake()
  const { hitokoto, lines } = settings.value
  if (hitokoto && rand() < 0.5 && Date.now() - lastHitokoto >= HITOKOTO_GAP_MS) {
    lastHitokoto = Date.now()
    const sentence = await fetchHitokoto()
    if (sentence) {
      say({ text: sentence, mood: 'happy' })
      return
    }
  }
  say(randomLine(rand, lines))
}

function hide() {
  choseHidden.value = true
  hidden.value = true
  text.value = ''
  saveSettings({ hidden: true })
  // 按下去的按钮随桌宠一起消失, 焦点得落到召唤按钮上, 不然键盘用户会被打回页面顶部
  nextTick(() => summonBtn.value?.focus())
}
function show() {
  choseHidden.value = true
  hidden.value = false
  saveSettings({ hidden: false })
  // 收起期间计时器还在跑, 可能已经打瞌睡了: 叫出来时先醒过来,
  // 否则气泡收完表情会一直停在笑脸上
  asleep.value = false
  lastActive = Date.now()
  say({ text: '我回来啦～', mood: 'happy' })
  nextTick(() => petBody.value?.focus())
}

// 换装只在能用的形象里轮换: 加载失败的那个先跳过
const canChangeSkin = computed(() => settings.value.visitorSkin && availableSkins.value.length > 1)
function changeSkin() {
  const next = nextSkin(skinName.value, availableSkins.value)
  visitorSkin.value = next
  saveSettings({ skin: next })
  say({ text: `换成${PET_SKIN_NAMES[next]}啦`, mood: 'happy' })
}

function toggleMute() {
  muted.value = !muted.value
  saveSettings({ muted: muted.value })
  if (muted.value)
    text.value = ''
  else
    say({ text: '我又可以说话啦', mood: 'happy' })
}

const style = computed(() => ({ left: `${pos.value.x}px`, bottom: `${pos.value.y}px` }))

let greetTimer = null
onMounted(() => {
  pos.value = fit(loadPos() ?? defaultPos())
  mood.value = restingMood()
  idleTimer = setInterval(checkIdle, 5000)
  // 等首屏和用户信息回来再打招呼, 能带上昵称; 当前页面有专属台词就优先说它
  greetTimer = setTimeout(() => {
    if (!spoke)
      say(pageLine(route?.name) ?? greeting(new Date().getHours(), userStore.nickname))
  }, 1500)
})
onBeforeUnmount(() => {
  clearTimeout(bubbleTimer)
  clearTimeout(greetTimer)
  clearInterval(idleTimer)
})

defineExpose({ mood, text, hidden, asleep, pos, muted, skinName, skinFailed, petSize, say, poke })
</script>

<template>
  <div v-if="enabled" class="desk-pet fixed z-20 select-none print:hidden" :style="style">
    <template v-if="!hidden">
      <Transition name="pet-bubble">
        <div
          v-if="text"
          class="pet-bubble absolute w-max rounded-xl bg-surface px-3 py-2 text-sm text-main leading-relaxed shadow-md ring-1 ring-line"
          :class="[
            bubbleBelow ? 'top-full mt-2' : 'bottom-full mb-2',
            bubbleOnRight ? 'right-0' : 'left-0',
          ]"
          role="status"
          aria-live="polite"
        >
          {{ text }}
        </div>
      </Transition>
      <!-- 悬停出现的小工具条: 换装 / 静音 / 隐藏 -->
      <div class="pet-tools absolute top-0 z-1 flex flex-col gap-1" :class="bubbleOnRight ? 'left-0' : 'right-0'">
        <button
          v-if="canChangeSkin"
          type="button"
          class="pet-tool"
          aria-label="换个形象"
          title="换个形象"
          @click.stop="changeSkin"
        >
          <span class="i-mdi:tshirt-crew-outline block h-4 w-4" />
        </button>
        <button
          type="button"
          class="pet-tool"
          :aria-label="muted ? '让桌宠说话' : '让桌宠安静'"
          :title="muted ? '让桌宠说话' : '让桌宠安静'"
          :aria-pressed="muted"
          @click.stop="toggleMute"
        >
          <span class="block h-4 w-4" :class="muted ? 'i-mdi:volume-off' : 'i-mdi:volume-high'" />
        </button>
        <button
          v-if="hasCustomPos"
          type="button"
          class="pet-tool"
          aria-label="回到原位"
          title="回到原位"
          @click.stop="resetPos"
        >
          <span class="i-mdi:backup-restore block h-4 w-4" />
        </button>
        <button
          type="button"
          class="pet-tool"
          aria-label="隐藏桌宠"
          title="隐藏桌宠"
          @click.stop="hide"
        >
          <span class="i-mdi:close block h-4 w-4" />
        </button>
      </div>
      <div
        ref="petBody"
        class="pet-body cursor-grab touch-none active:cursor-grabbing"
        :style="{ width: `${petSize.w}px`, height: `${petSize.h}px` }"
        role="button"
        tabindex="0"
        aria-label="桌宠：点一下和它说话，按住可以拖动，方向键移动，Home 回到原位"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerCancel"
        @keydown="onKeydown"
        @keydown.enter.prevent="poke()"
        @keydown.space.prevent="poke()"
      >
        <component :is="skin.component" :mood="mood" v-bind="skinProps" @error="onSkinError" />
      </div>
    </template>
    <button
      v-else
      ref="summonBtn"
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
.pet-tool {
  display: flex;
  width: 1.5rem;
  height: 1.5rem;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 9999px;
  cursor: pointer;
  color: var(--c-text-muted);
  background: var(--c-surface);
  box-shadow: 0 0 0 1px var(--c-border), 0 1px 3px rgb(0 0 0 / 0.12);
}

.pet-tool:hover {
  color: var(--c-text);
}

.pet-tools {
  opacity: 0;
  transition: opacity 0.2s ease;
}

.desk-pet:hover .pet-tools,
.pet-tools:focus-within {
  opacity: 1;
}

/* 触屏没有 hover, 工具条常显 */
@media (hover: none) {
  .pet-tools {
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
