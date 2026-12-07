<script setup>
import { computed, ref, watch } from 'vue'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'

/*
文章收藏按钮: 和点赞放在一起, 但收藏是「给自己看的」, 不计数也不触发桌宠。
未登录时点它打开登录框; 服务端的增删都是幂等的, 连点不会出问题,
这里再用 pending 挡住, 避免同一个按钮上并发两个请求。
*/
const props = defineProps({
  articleId: Number,
  isFavorite: Boolean,
})

const userStore = useUserStore()
const appStore = useAppStore()

const saved = ref(!!props.isFavorite)
watch(() => props.isFavorite, (val) => {
  saved.value = !!val
})

const pending = ref(false)

async function toggle() {
  if (!userStore.userId) {
    appStore.setLoginFlag(true)
    return
  }
  if (pending.value)
    return
  pending.value = true
  const next = !saved.value
  try {
    if (next)
      await api.saveFavorite(props.articleId)
    else
      await api.removeFavorite(props.articleId)
    saved.value = next
    window.$message?.success(next ? '已收藏，在个人中心可以找到' : '已取消收藏')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    pending.value = false
  }
}

const label = computed(() => (saved.value ? '取消收藏' : '收藏'))
</script>

<template>
  <button
    type="button"
    class="inline-flex items-center gap-1 rounded-full border border-line px-4 py-1.5 text-sm transition-colors hover:border-primary hover:text-primary"
    :class="saved ? 'text-primary' : 'text-main'"
    :disabled="pending"
    :aria-pressed="saved"
    :aria-label="label"
    @click="toggle"
  >
    <span :class="saved ? 'i-mdi:bookmark' : 'i-mdi:bookmark-outline'" aria-hidden="true" />
    {{ label }}
  </button>
</template>
