<script setup>
// 统一的空状态: 图标 + 标题 + 一句说明, 可选操作插槽。
// 以前每个页面各写各的间距和字号, 有的只有一行灰字、有的带插画, 深浅主题下也不一致。
defineProps({
  icon: {
    type: String,
    default: 'i-mdi:inbox-outline',
  },
  title: {
    type: String,
    default: '',
  },
  description: {
    type: String,
    default: '',
  },
  // 弹窗、下拉、侧栏这类窄容器用小号
  compact: {
    type: Boolean,
    default: false,
  },
  // 撑满父容器并垂直居中, 用于固定高度的弹窗结果区
  fill: {
    type: Boolean,
    default: false,
  },
})
</script>

<template>
  <div class="flex flex-col items-center text-center" :class="fill ? 'h-full justify-center' : compact ? 'py-8' : 'py-16'">
    <span
      v-if="icon"
      :class="[icon, compact || fill ? 'mb-2 text-3xl' : 'mb-3 text-5xl']"
      class="empty-icon color-muted opacity-50"
      aria-hidden="true"
    />
    <p v-if="title" class="font-bold" :class="compact || fill ? 'text-sm' : 'text-lg'">
      {{ title }}
    </p>
    <p v-if="description" class="mt-2 color-muted" :class="compact || fill ? 'text-xs' : 'text-sm'">
      {{ description }}
    </p>
    <slot />
  </div>
</template>
