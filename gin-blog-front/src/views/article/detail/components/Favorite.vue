<script setup>
import { computed, ref, watch } from 'vue'

import api from '@/api'
import { capabilities } from '@/data'
import { useAppStore, useUserStore } from '@/store'

/*
文章收藏按钮: 和点赞放在一起, 但收藏是「给自己看的」, 不计数也不触发桌宠。
未登录时点它打开登录框; 服务端的增删都是幂等的, 连点不会出问题,
这里再用 pending 挡住, 避免同一个按钮上并发两个请求。
*/
const props = defineProps({
  articleId: Number,
  isFavorite: Boolean,
  favoriteCount: { type: Number, default: 0 },
})

const userStore = useUserStore()
const appStore = useAppStore()

const saved = ref(!!props.isFavorite)
watch(() => props.isFavorite, (val) => {
  saved.value = !!val
})

const pending = ref(false)

// 收藏数: 收藏 / 取消收藏后跟着 ±1, 不用等下次刷新
const count = ref(props.favoriteCount ?? 0)
watch(() => props.favoriteCount, (val) => {
  count.value = val ?? 0
})

async function toggle() {
  // 未登录: 登录成功后自动把这次收藏补上, 不用用户回来再点一次
  if (!userStore.loggedIn) {
    appStore.setAfterLogin(() => toggle())
    appStore.setLoginFlag(true)
    return
  }
  if (pending.value)
    return
  pending.value = true
  const next = !saved.value
  // 请求在途时退出登录 / token 过期: 响应回来时账号已经换了, 本地状态不能再改。
  // 用登录代际而不是 userId: 资料还没回来时 userId 是 '', 会把成功的收藏丢掉
  const epoch = userStore.authEpoch
  try {
    if (next)
      await api.saveFavorite(props.articleId)
    else
      await api.removeFavorite(props.articleId)
    if (epoch !== userStore.authEpoch || !userStore.loggedIn) {
      return
    }
    saved.value = next
    count.value = Math.max(0, count.value + (next ? 1 : -1))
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
  <!-- 收藏存在账号下, 静态站没有账号; 本地的「稍后读」不受影响 -->
  <button
    v-if="capabilities.reaction"
    type="button"
    class="inline-flex items-center gap-1 border border-line rounded-full px-4 py-1.5 text-sm transition-colors hover:border-primary hover:text-primary"
    :class="saved ? 'text-primary' : 'text-main'"
    :disabled="!articleId || pending"
    :aria-pressed="saved"
    :aria-busy="pending"
    :aria-label="label"
    @click="toggle"
  >
    <span :class="saved ? 'i-mdi:bookmark' : 'i-mdi:bookmark-outline'" aria-hidden="true" />
    {{ label }}
    <span v-if="count" class="text-xs color-muted tabular-nums">{{ count }}</span>
  </button>
</template>
