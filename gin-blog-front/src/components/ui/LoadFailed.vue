<script setup>
defineProps({
  title: {
    type: String,
    default: '加载失败',
  },
  hint: {
    type: String,
    default: '网络或服务暂时不可用，请稍后再试',
  },
})

const emit = defineEmits(['retry'])
</script>

<template>
  <div role="alert" class="py-12 text-center space-y-3">
    <span class="i-mdi:cloud-alert-outline mx-auto block text-5xl text-muted" aria-hidden="true" />
    <p class="font-medium">
      {{ title }}
    </p>
    <p class="text-sm color-muted">
      {{ hint }}
    </p>
    <button type="button" class="the-button" @click="emit('retry')">
      重新加载
    </button>
  </div>
</template>
