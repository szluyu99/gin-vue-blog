<script setup>
import { onClickOutside, onKeyStroke } from '@vueuse/core'
import { nextTick, ref, watch } from 'vue'

import { isReadMarkEnabled, setReadMarkEnabled } from '@/composables/useReadHistory'
import { useAppStore } from '@/store'
import { THEME_MODES, THEME_STYLES } from '@/utils/theme'

/*
主题面板: 风格 × 明暗

不是模态框: 选的时候要能看到背后的页面实时变化, 所以不加遮罩、不锁滚动。
桌面端浮在右下角工具条旁边, 窄屏变成贴底的面板。Esc 或点外面关闭。
*/
const appStore = useAppStore()
const panelRef = ref(null)

// 正文用默认字体还是宋体: 只影响文章正文, 代码块仍是等宽字体
const READING_FONTS = [
  { key: 'sans', name: '默认' },
  { key: 'serif', name: '宋体' },
]

// 列表里是否标出读过的文章
const markRead = ref(isReadMarkEnabled())
function toggleMarkRead() {
  markRead.value = setReadMarkEnabled(!markRead.value)
}

// 调乱了可以一键把「阅读」三项恢复默认, 不影响主题风格和明暗
function resetReading() {
  appStore.setReadingFont('sans')
  appStore.setSpeechRate(1)
  markRead.value = setReadMarkEnabled(true)
}

// 文章朗读语速
const SPEECH_RATES = [
  { value: 0.9, name: '慢' },
  { value: 1, name: '正常' },
  { value: 1.2, name: '快' },
]

function close() {
  appStore.setThemePanelFlag(false)
}

onClickOutside(panelRef, (e) => {
  // 点打开按钮本身时交给按钮切换, 否则这里先关、按钮再开, 看起来像点不动
  if (e.target?.closest?.('[data-theme-toggle]')) {
    return
  }
  if (appStore.themePanelFlag) {
    close()
  }
})

onKeyStroke('Escape', () => {
  if (appStore.themePanelFlag) {
    close()
  }
})

// 打开后把焦点放进面板, 键盘用户可以直接用方向键 / Tab 选;
// 关闭后焦点要回到打开前的元素, 否则会落回 body, 下次 Tab 从文档顶部重来
let focusBeforeOpen = null
watch(() => appStore.themePanelFlag, async (open) => {
  if (open) {
    focusBeforeOpen = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    panelRef.value?.querySelector('[aria-checked="true"]')?.focus()
  }
  else if (focusBeforeOpen) {
    focusBeforeOpen.focus?.()
    focusBeforeOpen = null
  }
})

function swatch(item) {
  return item.swatch[appStore.isDark ? 'dark' : 'light']
}

// 用卡片中心做圆形展开的圆心; 键盘触发时拿不到指针坐标, 也从卡片中心开始
function chooseStyle(item, event) {
  const rect = event?.currentTarget?.getBoundingClientRect?.()
  appStore.setStyle(item.key, {
    origin: rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : undefined,
  })
}

// 风格太多挑不过来: 随机换一套, 永远避开当前这套
function randomStyle() {
  const others = THEME_STYLES.filter(item => item.key !== appStore.style)
  if (!others.length) {
    return
  }
  const picked = others[Math.floor(Math.random() * others.length)]
  const rect = panelRef.value?.getBoundingClientRect?.()
  appStore.setStyle(picked.key, {
    origin: rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : undefined,
  })
}
</script>

<template>
  <Transition name="theme-panel">
    <section
      v-if="appStore.themePanelFlag"
      ref="panelRef"
      role="dialog"
      aria-label="主题设置"
      class="theme-card fixed inset-x-3 bottom-3 z-30 max-h-[80vh] overflow-y-auto p-4 sm:inset-x-auto sm:bottom-20 sm:right-14 sm:w-[340px]"
      style="--card-blur: blur(18px) saturate(150%)"
    >
      <div class="mb-3 flex items-center justify-between">
        <h2 class="flex items-center gap-1.5 text-base font-bold">
          <span class="i-mdi:palette-outline text-lg text-primary" /> 主题
        </h2>
        <div class="flex items-center gap-1">
          <button
            type="button"
            class="h-7 w-7 f-c-c rounded-full color-muted transition-colors hover:bg-surface-soft hover:text-main"
            aria-label="随机切换主题风格"
            title="随机换一套风格"
            @click="randomStyle"
          >
            <span class="i-mdi:dice-multiple-outline" />
          </button>
          <button
            type="button"
            class="h-7 w-7 f-c-c rounded-full color-muted transition-colors hover:bg-surface-soft hover:text-main"
            aria-label="关闭主题设置"
            @click="close"
          >
            <span class="i-mdi:close" />
          </button>
        </div>
      </div>

      <!-- 明暗 -->
      <p class="mb-2 text-xs color-muted tracking-wide">
        明暗
      </p>
      <div role="radiogroup" aria-label="明暗模式" class="grid grid-cols-3 mb-4 gap-1 rounded-full bg-surface-soft p-1">
        <button
          v-for="mode of THEME_MODES" :key="mode.key"
          type="button"
          role="radio"
          :aria-checked="appStore.themeMode === mode.key"
          class="f-c-c gap-1 rounded-full py-1.5 text-sm transition-all"
          :class="appStore.themeMode === mode.key ? 'bg-surface text-primary font-medium shadow-sm' : 'color-muted hover:text-main'"
          @click="appStore.setThemeMode(mode.key)"
        >
          <span :class="mode.icon" /> {{ mode.name }}
        </button>
      </div>

      <!-- 风格 -->
      <p class="mb-2 text-xs color-muted tracking-wide">
        风格
      </p>
      <div role="radiogroup" aria-label="主题风格" class="grid grid-cols-2 gap-2">
        <button
          v-for="item of THEME_STYLES" :key="item.key"
          type="button"
          role="radio"
          :aria-checked="appStore.style === item.key"
          :data-style-option="item.key"
          class="group relative overflow-hidden border-2 rounded-xl p-2 text-left transition-all"
          :class="appStore.style === item.key ? 'border-primary' : 'border-transparent bg-surface-soft hover:border-line'"
          @click="chooseStyle(item, $event)"
        >
          <!-- 迷你预览: 底色 + 一张卡片 + 主色条 + 强调色点 -->
          <div
            class="relative mb-2 h-14 overflow-hidden rounded-lg"
            :style="{ background: swatch(item)[0] }"
            aria-hidden="true"
          >
            <div
              class="absolute left-2 top-2 h-10 w-[62%] rounded-md"
              :style="{ background: appStore.isDark ? 'rgb(255 255 255 / 0.08)' : '#fff', boxShadow: '0 4px 10px -6px rgb(0 0 0 / 0.35)' }"
            />
            <div class="absolute left-4 top-4 h-1.5 w-[40%] rounded-full" :style="{ background: swatch(item)[1] }" />
            <div class="absolute left-4 top-7 h-1 w-[30%] rounded-full opacity-40" :style="{ background: swatch(item)[1] }" />
            <div class="absolute right-3 top-3 h-4 w-4 rounded-full" :style="{ background: swatch(item)[2] }" />
            <div class="absolute bottom-2 right-3 h-3 w-8 rounded-full" :style="{ background: swatch(item)[1] }" />
          </div>
          <p class="flex items-center justify-between text-sm font-medium">
            {{ item.name }}
            <span v-if="appStore.style === item.key" class="i-mdi:check-circle text-primary" />
          </p>
          <p class="truncate text-xs color-muted">
            {{ item.desc }}
          </p>
        </button>
      </div>
      <!-- 特效开关: 只影响装饰层, 关掉后主题色与排版完全不变 -->
      <p class="mb-2 mt-4 text-xs color-muted tracking-wide">
        特效
      </p>
      <button
        type="button"
        role="switch"
        :aria-checked="appStore.effects"
        data-effects-toggle
        class="w-full flex items-center justify-between rounded-xl bg-surface-soft px-3 py-2 text-sm transition-colors hover:bg-line"
        @click="appStore.toggleEffects()"
      >
        <span class="flex items-center gap-2">
          <span class="i-mdi:creation-outline text-primary" aria-hidden="true" /> 页面动效
        </span>
        <span
          class="relative h-5 w-9 shrink-0 rounded-full transition-colors"
          :class="appStore.effects ? 'bg-primary' : 'bg-line'"
          aria-hidden="true"
        >
          <span
            class="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
            :class="appStore.effects ? 'translate-x-4' : ''"
          />
        </span>
      </button>
      <p class="mt-1 text-xs color-muted">
        氛围光、卡片倾斜、页面转场与封面视差，关闭后只保留静态样式
      </p>

      <!-- 正文字体: 长文有人更习惯宋体 -->
      <p class="mb-2 mt-4 text-xs color-muted tracking-wide">
        阅读
      </p>
      <div class="flex gap-1 rounded-xl bg-surface-soft p-1" role="group" aria-label="正文字体">
        <button
          v-for="item of READING_FONTS" :key="item.key"
          type="button"
          class="flex-1 rounded-lg py-1.5 text-sm transition-colors"
          :class="appStore.readingFont === item.key ? 'bg-surface font-medium text-primary shadow-sm' : 'color-muted hover:text-main'"
          :aria-pressed="appStore.readingFont === item.key"
          :data-font-option="item.key"
          @click="appStore.setReadingFont(item.key)"
        >
          {{ item.name }}
        </button>
      </div>
      <p class="mt-1 text-xs color-muted">
        只影响文章正文，代码块不受影响
      </p>

      <!-- 朗读语速: 和正文字体一起放在「阅读」里, 开始朗读时生效 -->
      <p class="mb-2 mt-3 text-xs color-muted tracking-wide">
        朗读语速
      </p>
      <div class="flex gap-1 rounded-xl bg-surface-soft p-1" role="group" aria-label="朗读语速">
        <button
          v-for="item of SPEECH_RATES" :key="item.value"
          type="button"
          class="flex-1 rounded-lg py-1.5 text-sm transition-colors"
          :class="appStore.speechRate === item.value ? 'bg-surface font-medium text-primary shadow-sm' : 'color-muted hover:text-main'"
          :aria-pressed="appStore.speechRate === item.value"
          :aria-label="`朗读语速：${item.name}`"
          :data-speech-rate="item.value"
          @click="appStore.setSpeechRate(item.value)"
        >
          {{ item.name }}
        </button>
      </div>

      <!-- 已读标记: 有人觉得进度标签分散注意力, 可以整体关掉 -->
      <button
        type="button"
        role="switch"
        :aria-checked="markRead"
        data-mark-read-toggle
        class="mt-3 w-full flex items-center justify-between rounded-xl bg-surface-soft px-3 py-2 text-sm transition-colors hover:bg-line"
        @click="toggleMarkRead"
      >
        <span class="flex items-center gap-2">
          <span class="i-mdi:check-circle-outline text-primary" aria-hidden="true" /> 标出读过的文章
        </span>
        <span
          class="relative h-5 w-9 shrink-0 rounded-full transition-colors"
          :class="markRead ? 'bg-primary' : 'bg-line'"
          aria-hidden="true"
        >
          <span
            class="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
            :class="markRead ? 'translate-x-4' : ''"
          />
        </span>
      </button>
      <p class="mt-1 flex items-center justify-between text-xs color-muted">
        <span>在首页、列表和搜索结果里显示「已读」与阅读进度</span>
        <button type="button" class="shrink-0 text-primary hover:underline" data-reset-reading @click="resetReading">
          恢复默认
        </button>
      </p>
    </section>
  </Transition>
</template>

<style scoped>
.theme-panel-enter-active,
.theme-panel-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.theme-panel-enter-from,
.theme-panel-leave-to {
  opacity: 0;
  transform: translateY(12px) scale(0.98);
}
</style>
