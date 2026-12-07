<script setup>
import { NPopover } from 'naive-ui'

import { useThemeStore } from '@/store'
import { THEME_MODES, THEME_PRESETS } from '@/utils/theme'

/*
顶栏的主题面板: 明暗 (浅 / 深 / 跟随系统) + 主色预设

选完立即生效并记在 gvb_admin_theme 里, 刷新、重新登录后保持。
*/
const themeStore = useThemeStore()

function swatch(preset) {
  return themeStore.darkMode ? preset.dark : preset.light
}
</script>

<template>
  <NPopover trigger="click" placement="bottom-end" :show-arrow="false" style="padding: 14px; border-radius: 14px">
    <template #trigger>
      <button type="button" class="header-btn" aria-label="主题设置" title="主题设置" data-theme-toggle>
        <span class="i-mdi:palette-outline" />
      </button>
    </template>

    <div class="w-[260px]" role="group" aria-label="主题设置">
      <p class="text-subtle mb-2 text-xs">
        明暗
      </p>
      <div role="radiogroup" aria-label="明暗模式" class="grid grid-cols-3 mb-4 gap-1 rounded-full bg-primary/8 p-1">
        <button
          v-for="mode of THEME_MODES" :key="mode.key"
          type="button" role="radio"
          :aria-checked="themeStore.mode === mode.key"
          :data-mode-option="mode.key"
          class="flex items-center justify-center gap-1 rounded-full py-1.5 text-xs transition-all"
          :class="themeStore.mode === mode.key ? 'bg-primary text-white dark:text-black font-medium shadow-sm' : 'op-75 hover:op-100'"
          @click="themeStore.setMode(mode.key)"
        >
          <span :class="mode.icon" /> {{ mode.name }}
        </button>
      </div>

      <p class="text-subtle mb-2 text-xs">
        主色
      </p>
      <div role="radiogroup" aria-label="主色" class="grid grid-cols-5 gap-2">
        <button
          v-for="preset of THEME_PRESETS" :key="preset.key"
          type="button" role="radio"
          :aria-checked="themeStore.preset === preset.key"
          :aria-label="preset.name"
          :title="preset.name"
          :data-preset-option="preset.key"
          class="flex flex-col items-center gap-1 rounded-lg py-1.5 text-xs transition-colors hover:bg-primary/8"
          @click="themeStore.setPreset(preset.key)"
        >
          <span
            class="h-7 w-7 flex items-center justify-center rounded-full shadow-sm transition-transform"
            :class="themeStore.preset === preset.key ? 'scale-110' : ''"
            :style="{
              background: swatch(preset),
              boxShadow: themeStore.preset === preset.key ? `0 0 0 2px var(--card-color), 0 0 0 4px ${swatch(preset)}` : undefined,
            }"
          >
            <span v-if="themeStore.preset === preset.key" class="i-mdi:check text-sm" :class="themeStore.darkMode ? 'text-black' : 'text-white'" />
          </span>
          <span class="op-75">{{ preset.name }}</span>
        </button>
      </div>
    </div>
  </NPopover>
</template>
