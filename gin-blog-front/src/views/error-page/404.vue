<script setup>
import BannerPage from '@/components/BannerPage.vue'
</script>

<template>
  <!-- 不传 title 时横幅里的 h1 是空的, 读屏会读到一个没有内容的标题 -->
  <BannerPage title="404 资源不存在" label="404" card>
    <div class="text-center">
      <span class="text-8">
        404 资源不存在
      </span>
      <div class="flex justify-center">
        <img class="w-50" src="/images/404.svg" alt="404">
      </div>
      <button @click="$router.push('/')">
        回到首页
      </button>
    </div>
  </BannerPage>
</template>
