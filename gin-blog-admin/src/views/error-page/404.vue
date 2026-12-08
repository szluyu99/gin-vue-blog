<script setup>
import { NButton, NResult, NSpace } from 'naive-ui'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import AppPage from '@/components/common/AppPage.vue'

const route = useRoute()
const router = useRouter()

// 路由守卫把原本想访问的地址放在 query.path 里, 直接打开 /404 时没有
const requested = computed(() => (typeof route.query.path === 'string' ? route.query.path : ''))
// 来源页面也由守卫带过来: 直接 router.back() 会回到那个打不开的地址, 又被弹回 404
const from = computed(() => (typeof route.query.from === 'string' ? route.query.from : ''))

function goBack() {
  if (from.value && from.value !== '/404' && from.value !== requested.value) {
    // 用 replace 而不是 back: 退到失效地址会被守卫再次送到 404, 看起来像按钮没反应
    router.replace(from.value)
  }
  else {
    router.replace('/')
  }
}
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
          <div class="space-y-4">
            <!-- 贴出原本的地址, 方便判断是链接写错还是手输错; 纯文本插值, 不会当 HTML -->
            <p v-if="requested" class="break-all text-sm color-gray-500">
              请求的地址：{{ requested }}
            </p>
            <NSpace justify="center">
              <NButton @click="goBack">
                返回上一页
              </NButton>
              <NButton type="primary" @click="router.replace('/')">
                返回首页
              </NButton>
            </NSpace>
          </div>
        </template>
      </NResult>
    </main>
  </AppPage>
</template>
