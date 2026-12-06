<script setup>
import { useFullscreen } from '@vueuse/core'

const { isFullscreen, toggle } = useFullscreen()
</script>

<template>
  <button
    type="button" class="header-btn"
    :aria-label="isFullscreen ? '退出全屏' : '全屏'" :title="isFullscreen ? '退出全屏' : '全屏'"
    @click="toggle"
  >
    <span v-if="isFullscreen" class="i-ant-design:fullscreen-exit-outlined" />
    <span v-else class="i-ant-design:fullscreen-outlined" />
  </button>
</template>
