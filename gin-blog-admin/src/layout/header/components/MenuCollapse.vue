<script setup>
import { useMediaQuery } from '@vueuse/core'
import { useThemeStore } from '@/store'

const themeStore = useThemeStore()
// 窄屏(<=767px)侧栏固定收成图标栏, 折叠按钮改的是桌面端持久化偏好,
// 点了只会改掉桌面上的选择而不是展开侧栏, 干脆不展示
const isNarrow = useMediaQuery('(max-width: 767px)')
</script>

<template>
  <button
    v-if="!isNarrow"
    type="button" class="header-btn"
    :aria-label="themeStore.collapsed ? '展开侧边栏' : '收起侧边栏'"
    :aria-expanded="!themeStore.collapsed"
    @click="themeStore.switchCollapsed"
  >
    <i v-if="themeStore.collapsed" class="i-mdi:format-indent-increase" />
    <i v-else class="i-mdi:format-indent-decrease" />
  </button>
</template>
