<script setup>
defineProps({
  show: {
    type: Boolean,
    default: true,
  },
  color: {
    type: String,
    default: 'rgb(var(--c-primary))', // 主题色, 跟着主题风格走
  },
  thickness: {
    type: Number,
    default: 4,
  },
  size: {
    type: Number,
    default: 32,
  },
})
</script>

<template>
  <!-- 轨道颜色跟主题线色走: 原来写死 gray-300, 深色主题下是一圈比背景亮很多的浅灰,
       和页面里其他描边完全不是一回事。厚度直接用 inline style, 动态拼出来的
       `border-4` 这类类名 UnoCSS 扫不到, 一直是空转 -->
  <div
    :style="{
      height: `${size}px`,
      width: `${size}px`,
    }"
  >
    <slot name="icon">
      <div
        class="inline-block h-full w-full animate-spin border-line rounded-full bg-transparent"
        :style="{
          'border-right-color': color,
          'border-width': `${thickness}px`,
          'border-style': 'solid',
        }"
      >
        <span class="sr-only">loading</span>
      </div>
    </slot>
  </div>
</template>
