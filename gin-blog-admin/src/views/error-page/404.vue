<script setup>
import { NButton, NResult } from 'naive-ui'
import AppPage from '@/components/common/AppPage.vue'
</script>

<template>
  <AppPage>
    <!-- 主内容地标: 登录页和后台外壳都有, 错误页也别漏了 -->
    <main class="h-full">
      <h1 class="sr-only">
        页面不存在
      </h1>
      <NResult m-auto status="404" description="抱歉，您访问的页面不存在。">
        <template #icon>
          <!-- 插图是装饰, 文字说明在 description 里; 窄屏按比例缩小 -->
          <img src="/image/404.webp" width="500" height="500" alt="" class="h-auto max-w-full">
        </template>
        <template #footer>
          <NButton @click="$router.replace('/')">
            返回首页
          </NButton>
        </template>
      </NResult>
    </main>
  </AppPage>
</template>
