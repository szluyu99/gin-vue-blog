<script setup>
import { useRouter } from 'vue-router'

import BannerPage from '@/components/BannerPage.vue'

const router = useRouter()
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
        <img class="w-50" src="/images/404.svg" alt="页面不存在">
      </div>
      <div class="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button type="button" class="btn-primary px-5 py-2" @click="router.push('/')">
          回到首页
        </button>
        <RouterLink to="/search" class="px-5 py-2 text-primary hover:underline">
          搜索文章
        </RouterLink>
      </div>
    </div>
  </BannerPage>
</template>
