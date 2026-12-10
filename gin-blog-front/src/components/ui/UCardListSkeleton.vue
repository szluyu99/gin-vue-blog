<script setup>
/*
卡片列表骨架屏

搜索结果这类「一排主题卡片」的页面, 加载时只转一个圈会让整块内容突然出现;
按卡片的真实版式占位, 数据和版式替换时位置基本不动。
 */
defineProps({
  // 占位卡片数
  count: { type: Number, default: 4 },
  // 每张卡片底部的文字行数
  lines: { type: Number, default: 2 },
  // 读屏文案
  label: { type: String, default: '加载中' },
})
</script>

<template>
  <div class="animate-pulse space-y-4" aria-busy="true" aria-live="polite" data-card-skeleton>
    <span class="sr-only">{{ label }}</span>
    <div v-for="i of count" :key="i" class="theme-card p-4 space-y-2.5">
      <div class="h-5 w-2/3 rounded bg-surface-soft" />
      <div class="h-3 w-1/3 rounded bg-surface-soft" />
      <div
        v-for="j of lines" :key="j"
        class="h-4 rounded bg-surface-soft"
        :style="{ width: j === lines ? '70%' : '100%' }"
      />
    </div>
  </div>
</template>
