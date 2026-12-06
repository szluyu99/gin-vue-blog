<script setup>
import { useThemeStore } from '@/store'

const themeStore = useThemeStore()
</script>

<template>
  <button
    type="button" class="header-btn"
    :aria-label="themeStore.collapsed ? '展开侧边栏' : '收起侧边栏'"
    :aria-expanded="!themeStore.collapsed"
    @click="themeStore.switchCollapsed"
  >
    <i v-if="themeStore.collapsed" class="i-mdi:format-indent-increase" />
    <i v-else class="i-mdi:format-indent-decrease" />
  </button>
</template>
