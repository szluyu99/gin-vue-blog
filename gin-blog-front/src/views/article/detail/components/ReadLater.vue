<script setup>
import { computed } from 'vue'

import { readLaterItems, toggleReadLater } from '@/composables/useReadLater'

/*
稍后读: 不登录也能用, 只存在当前浏览器。
和服务器端「收藏」并列, 但收藏跨设备、需要账号, 这个适合临时把长文放一放。
*/
const props = defineProps({
  article: { type: Object, required: true },
})

const items = readLaterItems()
const saved = computed(() => items.value.some(item => item.id === Number(props.article.id)))
const label = computed(() => (saved.value ? '取消稍后读' : '稍后读'))

function toggle() {
  const added = toggleReadLater(props.article)
  window.$message?.success(added ? '已加入稍后读' : '已移出稍后读')
}
</script>

<template>
  <button
    type="button"
    class="inline-flex items-center gap-1 border border-line rounded-full px-4 py-1.5 text-sm transition-colors hover:border-primary hover:text-primary"
    :class="saved ? 'text-primary' : 'text-main'"
    :aria-pressed="saved"
    :aria-label="label"
    @click="toggle"
  >
    <span :class="saved ? 'i-mdi:bookmark-check' : 'i-mdi:bookmark-plus-outline'" aria-hidden="true" />
    {{ label }}
  </button>
</template>
