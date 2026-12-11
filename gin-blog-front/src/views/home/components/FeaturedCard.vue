<script setup>
import dayjs from 'dayjs'
import { computed } from 'vue'

import { categoryArticlesPath, imageUrl, seriesPagePath, tagArticlesPath } from '@/utils'
import { articleReadingMinutes } from '@/utils/reading'

const props = defineProps({
  article: {
    type: Object,
    required: true,
  },
  // 入场错峰的序号, 和首页其它卡片的 --i 一致
  idx: {
    type: Number,
    default: 0,
  },
})

const date = computed(() => dayjs(props.article.created_at))
</script>

<template>
  <article class="theme-card theme-card-hover card-enter group overflow-hidden" :style="{ '--i': idx }">
    <RouterLink :to="`/article/${article.id}`" class="block overflow-hidden bg-surface-soft">
      <img
        v-fade-image
        class="aspect-16/10 w-full object-cover transition-700 group-hover:scale-105"
        :src="imageUrl(article.img, 640)" :alt="article.title" loading="lazy"
      >
    </RouterLink>
    <div class="p-5 space-y-2.5">
      <div class="flex flex-wrap items-center text-xs color-muted">
        <span class="mr-2 flex items-center">
          <span class="i-mdi-calendar-month-outline mr-1" aria-hidden="true" />{{ date.format('YYYY-MM-DD') }}
        </span>
        <RouterLink
          v-if="article.category?.name"
          :to="categoryArticlesPath({ id: article.category_id, name: article.category.name })"
          class="mr-2 transition-colors hover:text-primary"
        >
          {{ article.category.name }}
        </RouterLink>
        <RouterLink
          v-if="article.series"
          :to="seriesPagePath(article.series)"
          class="mr-2 transition-colors hover:text-primary"
        >
          专栏 · {{ article.series }}
        </RouterLink>
        <RouterLink
          v-for="tag in article.tags" :key="tag.id" :to="tagArticlesPath(tag)"
          class="mr-2 transition-colors hover:text-primary"
        >
          #{{ tag.name }}
        </RouterLink>
        <!-- 和封面故事 / 列表卡片保持一致: 挑文章时能看出大概要读多久 -->
        <span class="flex items-center tabular-nums">
          <span class="i-mdi-book-clock-outline mr-1" aria-hidden="true" />约 {{ articleReadingMinutes(article) }} 分钟
        </span>
      </div>
      <RouterLink :to="`/article/${article.id}`">
        <h3 class="font-heading text-xl font-bold leading-snug transition-300 group-hover:text-primary">
          {{ article.title }}
        </h3>
      </RouterLink>
      <p class="ell-2 text-sm color-muted leading-6">
        {{ article.content }}
      </p>
    </div>
  </article>
</template>

<style scoped>
.ell-2 {
  display: -webkit-box;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
</style>
