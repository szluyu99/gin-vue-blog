<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'

import BannerPage from '@/components/BannerPage.vue'
import { publicAsset } from '@/utils'
import { openRandomArticle } from '@/utils/random-article'

const router = useRouter()

// 直接打开 404 (外链 / 收藏) 时 history 只有一条, back() 会停在原地
function goBack() {
  if (window.history.length > 1) {
    router.back()
  }
  else {
    router.push('/')
  }
}

// 迷路时不想再翻目录: 直接交给骰子跳一篇公开文章
const randomizing = ref(false)
async function goRandom() {
  if (randomizing.value) {
    return
  }
  randomizing.value = true
  try {
    await openRandomArticle(router)
  }
  finally {
    randomizing.value = false
  }
}
</script>

<template>
  <!-- 不传 title 时横幅里的 h1 是空的, 读屏会读到一个没有内容的标题 -->
  <BannerPage title="404 资源不存在" label="404" card>
    <div class="text-center">
      <p class="text-8">
        404
      </p>
      <p class="mt-2 color-muted">
        页面可能被删除了，或者地址写错了。
      </p>
      <div class="flex justify-center">
        <img class="w-50" :src="publicAsset('images/404.svg')" alt="页面不存在">
      </div>
      <div class="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button type="button" class="border border-line rounded-full px-5 py-2 transition-colors hover:border-primary/40 hover:text-primary" @click="goBack">
          返回上一页
        </button>
        <button type="button" class="btn-primary px-5 py-2" @click="router.push('/')">
          回到首页
        </button>
        <button
          type="button"
          class="border border-line rounded-full px-5 py-2 transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-60"
          :disabled="randomizing"
          @click="goRandom"
        >
          <span class="i-mdi:dice-multiple-outline mr-1 inline-block align-[-2px]" aria-hidden="true" />
          {{ randomizing ? '正在挑…' : '随便逛逛' }}
        </button>
        <RouterLink to="/search" class="px-5 py-2 text-primary hover:underline">
          搜索文章
        </RouterLink>
      </div>
    </div>
  </BannerPage>
</template>
