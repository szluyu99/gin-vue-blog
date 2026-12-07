<script setup>
defineProps({
  label: { type: String, default: '' },
  labelWidth: { type: Number, default: 80 },
  contentWidth: { type: Number, default: 220 },
})
</script>

<template>
  <!-- 用 label 包住文字和控件: 里面的输入框 / 下拉框能拿到这个名称,
       原来文字和控件是兄弟节点, 读屏只念「编辑框」「组合框」 -->
  <label class="flex items-center">
    <span v-if="label" class="flex-shrink-0" :style="{ width: `${labelWidth}px` }">
      {{ label }}
    </span>
    <span class="flex-shrink-0" :style="{ width: `${contentWidth}px` }">
      <slot />
    </span>
  </label>
</template>
