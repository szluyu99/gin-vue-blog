<script setup>
import dayjs from 'dayjs'
import { computed } from 'vue'

import { imageUrl } from '@/utils'

const props = defineProps({
  idx: Number,
  article: {},
})

// 与首页 params.page_size 保持一致
const PAGE_SIZE = 8

// 判断图片放置位置 (左 or 右)
// 圆角交给外层卡片的 overflow-hidden 统一裁, 这里只管左右位置
const isRightClass = computed(() => props.idx % 2 === 0 ? 'md:order-0' : 'md:order-1')

// 入场错峰的序号: idx 是全列表下标, 滚动加载后会一直涨,
// 按每页条数取模才能让每批新追加的卡片各自从 0 开始错峰
const enterIndex = computed(() => props.idx % PAGE_SIZE)
</script>

<template>
  <div
    class="theme-card theme-card-hover card-enter group h-[430px] w-full flex flex-col items-center overflow-hidden md:h-[280px] md:flex-row"
    :style="{ '--i': enterIndex }"
  >
    <!-- 封面图 -->
    <!-- 图区给个底色: 封面没加载出来时(图床挂了/懒加载还没到)这里是一块白洞 -->
    <div :class="isRightClass" class="h-[230px] w-full overflow-hidden bg-surface-soft md:h-full md:w-45/100">
      <RouterLink :to="`/article/${article.id}`">
        <!-- object-cover: 原来是默认的 fill(实测), 封面比例和容器不一致时会被拉伸变形 -->
        <img
          class="h-full w-full object-cover transition-700 group-hover:scale-105"
          loading="lazy" :src="imageUrl(article.img, 640)" :alt="article.title"
        >
      </RouterLink>
    </div>
    <!-- 文章信息 -->
    <div class="my-4 w-9/10 md:w-55/100 space-y-4 md:px-10">
      <RouterLink :to="`/article/${article.id}`">
        <span class="font-heading text-2xl font-bold leading-snug transition-300 group-hover:text-primary">
          {{ article.title }}
        </span>
      </RouterLink>
      <div class="flex flex-wrap text-sm color-muted">
        <!-- 置顶 -->
        <!-- 后端 Article.IsTop 是 bool, JSON 里是 true/false, 之前写的 === 1 永远为假 -->
        <!-- 强调色当小字不够 4.5:1, 文字用正文色, 强调色留给图钉图标和底色 -->
        <span v-if="article.is_top" class="flex items-center rounded-full bg-accent/12 px-2 text-main">
          <span class="i-carbon:align-vertical-top mr-1 text-accent" aria-hidden="true" /> 置顶
        </span>
        <span v-if="article.is_top" class="mx-1.5">|</span>
        <!-- 日期 -->
        <span class="flex items-center">
          <span class="i-mdi-calendar-month-outline mr-1" /> {{ dayjs(article.created_at).format('YYYY-MM-DD') }}
        </span>
        <span class="mx-1.5">|</span>
        <!-- 分类 -->
        <RouterLink :to="`/categories/${article.category_id}?name=${article.category?.name}`" class="flex items-center transition-colors hover:text-primary">
          <span class="i-mdi-inbox-full mr-1" /> {{ article.category?.name }}
        </RouterLink>
        <span class="mx-1.5">|</span>
        <!-- 标签 -->
        <div class="flex gap-1">
          <RouterLink v-for="tag in article.tags" :key="tag.id" :to="`/tags/${tag.id}?name=${tag.name}`" class="flex items-center transition-colors hover:text-primary">
            <span class="i-mdi-tag-multiple mr-1" /> {{ tag.name }}
          </RouterLink>
        </div>
      </div>
      <div class="ell-4 text-sm color-muted leading-6">
        {{ article.content }}
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 省略文字最多 N 行 */
.ell-4 {
  display: -webkit-box;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
}
</style>
