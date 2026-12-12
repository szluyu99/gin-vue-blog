<script setup>
import { computed } from 'vue'

import { hasReadHistory } from '@/composables/useReadHistory'

const props = defineProps({
  // 专栏名: 为空表示文章不属于专栏
  series: { type: String, default: '' },
  // 同专栏文章, 后端已按专栏序号排好
  articles: { type: Array, default: () => [] },
  currentId: { type: Number, default: 0 },
})

const currentIndex = computed(() => props.articles.findIndex(item => item.id === props.currentId))
const visible = computed(() => !!props.series && props.articles.length > 1)
</script>

<template>
  <nav v-if="visible" class="theme-card p-4" :aria-label="`专栏 ${series}`">
    <div class="mb-3 flex items-baseline justify-between gap-3">
      <p class="font-heading min-w-0 truncate font-bold">
        <RouterLink
          :to="`/series?name=${encodeURIComponent(series)}`"
          class="hover:text-primary"
          title="查看整个专栏"
        >
          专栏 · {{ series }}
        </RouterLink>
      </p>
      <span v-if="currentIndex >= 0" class="shrink-0 text-xs color-muted tabular-nums">
        {{ currentIndex + 1 }} / {{ articles.length }}
      </span>
    </div>
    <!-- 长专栏限高滚动: 一篇两三千字的系列也不该把评论区顶到屏幕外 -->
    <ol class="max-h-64 overflow-auto pr-1 space-y-1">
      <li v-for="(item, index) in articles" :key="item.id">
        <RouterLink
          :to="`/article/${item.id}`"
          class="flex gap-2 rounded px-2 py-1.5 text-sm transition-colors hover:bg-surface-soft"
          :class="item.id === currentId ? 'bg-primary/10 text-primary font-medium' : 'color-muted'"
          :aria-current="item.id === currentId ? 'page' : undefined"
        >
          <span class="shrink-0 tabular-nums">{{ index + 1 }}.</span>
          <span class="min-w-0 flex-1 truncate">{{ item.title }}</span>
          <span
            v-if="item.id !== currentId && hasReadHistory(item.id)"
            class="shrink-0 text-primary" title="已读"
          >
            <span class="i-mdi:check-circle text-base" aria-hidden="true" />
            <span class="sr-only">已读</span>
          </span>
        </RouterLink>
      </li>
    </ol>
  </nav>
</template>
