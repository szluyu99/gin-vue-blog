<script setup>
import { useRouter } from 'vue-router'

import BannerPage from '@/components/BannerPage.vue'

const router = useRouter()
</script>

<template>
  <!-- 相册还没做: 这里只是从菜单 / 旧链接进来的占位, 不说「禁止访问」吓人 -->
  <BannerPage title="相册" label="album" card>
    <div class="py-6 text-center">
      <p class="text-2xl font-bold">
        相册还在整理中
      </p>
      <p class="mt-2 color-muted">
        照片还没搬上来，先去逛逛文章和说说吧。
      </p>
      <div class="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button type="button" class="btn-primary px-5 py-2" @click="router.push('/')">
          回到首页
        </button>
        <RouterLink to="/talks" class="px-5 py-2 text-primary hover:underline">
          去看看说说
        </RouterLink>
      </div>
    </div>
  </BannerPage>
</template>
