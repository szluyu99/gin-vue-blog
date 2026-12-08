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
  // 重试请求在途时保持失败提示可见, 按钮置灰; 否则列表页会先闪一下
  // 上一页内容或「还没有数据」的空状态
  loading: {
    type: Boolean,
    default: false,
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
    <button type="button" class="the-button" :disabled="loading" @click="!loading && emit('retry')">
      {{ loading ? '加载中…' : '重新加载' }}
    </button>
  </div>
</template>
