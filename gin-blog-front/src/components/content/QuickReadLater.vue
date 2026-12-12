<script setup>
import { computed } from 'vue'

import { hasReadLater, toggleReadLater } from '@/composables/useReadLater'

const props = defineProps({
  article: {
    type: Object,
    required: true,
  },
})

const saved = computed(() => hasReadLater(props.article.id))

// 列表卡片上的快捷入口: 不用打开文章就能收进稍后读
function toggle() {
  const added = toggleReadLater(props.article)
  window.$message?.success(added ? '已加入稍后读' : '已移出稍后读')
}
</script>

<template>
  <button
    type="button"
    class="h-7 w-7 flex shrink-0 items-center justify-center rounded-full color-muted transition-colors hover:bg-primary/8 hover:text-primary"
    :class="saved ? 'text-primary' : ''"
    :aria-pressed="saved"
    :aria-label="saved ? `移出稍后读：${article.title}` : `稍后读：${article.title}`"
    :title="saved ? '移出稍后读' : '稍后读'"
    @click.stop.prevent="toggle"
  >
    <span :class="saved ? 'i-mdi:bookmark' : 'i-mdi:bookmark-outline'" class="text-lg" aria-hidden="true" />
  </button>
</template>
