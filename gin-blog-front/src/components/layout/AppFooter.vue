<script setup>
import { storeToRefs } from 'pinia'
import { computed } from 'vue'

import { readLaterItems } from '@/composables/useReadLater'
import { capabilities } from '@/data'
import { useAppStore } from '@/store'

const { blogInfo, blogConfig } = storeToRefs(useAppStore())

// 稍后读存在本地, 页脚入口带个数量, 不用点进去才知道有没有
const laterItems = readLaterItems()
const laterCount = computed(() => laterItems.value.length)

// 以前写死成「2022 By 阵、雨」, 别人部署出来页脚还是原作者; 改为读站点配置
const currentYear = new Date().getFullYear()
const startYear = computed(() => {
  const year = new Date(blogConfig.value.website_createtime).getFullYear()
  return Number.isFinite(year) ? year : currentYear
})
const record = computed(() => blogInfo.value.blog_config?.website_record)

// RSS 由后端按数据库生成, 只有真部署才有; mock 构建托管在 GitHub Pages,
// 点过去是 404, 干脆不显示; 静态站配置了站点地址时由导出脚本生成 (见 src/data/capabilities.js)
const showFeed = capabilities.feed
</script>

<template>
  <footer class="f-c-c">
    <div class="footer-wrap footer-text w-full px-5 py-10 text-center text-sm leading-8">
      <p>
        &copy; {{ startYear === currentYear ? currentYear : `${startYear} - ${currentYear}` }}
        <span v-if="blogConfig.website_author"> By {{ blogConfig.website_author }}</span>
      </p>
      <!-- 备案号和订阅入口: 没配置的不留空链接 -->
      <p class="flex flex-wrap items-center justify-center gap-x-4">
        <a v-if="record" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer" class="transition-opacity hover:opacity-80">
          {{ record }}
        </a>
        <RouterLink to="/series" class="inline-flex items-center gap-1 transition-opacity hover:opacity-80">
          <span class="i-mdi:bookshelf" aria-hidden="true" />
          专栏
        </RouterLink>
        <RouterLink to="/later" class="inline-flex items-center gap-1 transition-opacity hover:opacity-80">
          <span class="i-mdi:bookmark-multiple-outline" aria-hidden="true" />
          稍后读
          <span v-if="laterCount" class="tabular-nums opacity-80">{{ laterCount }}</span>
        </RouterLink>
        <a
          v-if="showFeed"
          :href="capabilities.feedUrl" type="application/rss+xml"
          class="inline-flex items-center gap-1 transition-opacity hover:opacity-80"
          aria-label="RSS 订阅"
        >
          <span class="i-mdi:rss" aria-hidden="true" />
          RSS 订阅
        </a>
      </p>
    </div>
  </footer>
</template>

<style scoped>
.footer-wrap {
  /* 浅色主题的页脚渐变偏亮, 白字只有 2.2~2.4:1; 文字色跟主题走 */
  color: var(--c-footer-text);
  /* 渐变跟着主题风格走; 纸墨风格是纯色, 动画对纯色没有效果, 不影响 */
  background: var(--c-footer-bg);
  background-size: 300% 300%;
  animation: Gradient 14s ease infinite;
}

@keyframes Gradient {
  0% {
    background-position: 0 50%;
  }
  50% {
    background-position: 100% 50%;
  }
  100% {
    background-position: 0 50%;
  }
}
</style>
