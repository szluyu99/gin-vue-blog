<script setup>
import dayjs from 'dayjs'
import { computed } from 'vue'

import QuickReadLater from '@/components/content/QuickReadLater.vue'
import { hasReadHistory } from '@/composables/useReadHistory'
import { categoryArticlesPath, imageUrl, seriesPagePath, tagArticlesPath } from '@/utils'
import { articleReadingMinutes } from '@/utils/reading'
import { loadPosition } from '@/utils/readingProgress'

const props = defineProps({
  idx: Number,
  article: {},
})

// 与首页 params.page_size 保持一致
const PAGE_SIZE = 8

// 读到一半的标出进度, 读完了的只标「已读」: 回头客一眼知道从哪接着看
function readBadge(id) {
  const percent = loadPosition(id)
  return percent ? `读到 ${percent}%` : '已读'
}

// 第一篇做成 hero, 其余是编辑式列表行: 左边日期、中间标题摘要、右边小图。
// 图不再左右交替 —— 交替大图会把注意力拽到图上, 整页只有一种节奏。
const hero = computed(() => props.idx === 0)
const date = computed(() => dayjs(props.article.created_at))
const enterIndex = computed(() => props.idx % PAGE_SIZE)

/*
hero 图是首屏 LCP 元素。本地上传的图有 /api/thumb 按需缩放, 窄屏没必要下 1280 宽:
给出 640 / 960 / 1280 三档, 由浏览器按视口挑。外链图 imageUrl 原样返回,
不拼 srcset, 免得三个候选是同一个地址。
*/
const heroSrcset = computed(() => {
  const img = props.article.img ?? ''
  if (!img.includes('/uploaded/')) {
    return undefined
  }
  return [640, 960, 1280].map(width => `${imageUrl(img, width)} ${width}w`).join(', ')
})
</script>

<template>
  <!-- 首篇: 大图 + 大字标题, 像刊物封面故事; 宽屏改成左图右文, 不再一直往下堆 -->
  <article
    v-if="hero"
    v-tilt
    class="theme-card theme-card-hover card-enter group grid overflow-hidden lg:grid-cols-[1.15fr_1fr]"
    :style="{ '--i': enterIndex }"
    data-hero="true"
  >
    <RouterLink :to="`/article/${article.id}`" class="block overflow-hidden bg-surface-soft lg:h-full">
      <img
        v-fade-image
        class="aspect-21/9 w-full object-cover transition-700 lg:aspect-auto lg:h-full group-hover:scale-105"
        :src="imageUrl(article.img, 1280)" :alt="article.title"
        :srcset="heroSrcset"
        sizes="(min-width: 1024px) 58vw, 100vw"
        loading="eager" fetchpriority="high"
      >
    </RouterLink>
    <div class="p-5 lg:flex lg:flex-col lg:justify-center space-y-3 md:p-8">
      <div class="flex flex-wrap text-sm color-muted">
        <span v-if="article.is_top" class="flex items-center rounded-full bg-accent/12 px-2 text-main">
          <span class="i-carbon:align-vertical-top mr-1 text-accent" aria-hidden="true" /> 置顶
        </span>
        <span v-if="article.is_top" class="mx-1.5">|</span>
        <!-- 只在本地记录, 换浏览器就没了; 给回头客一个「这篇看过了」的提示 -->
        <span
          v-if="hasReadHistory(article.id)"
          class="mr-2 flex items-center rounded-full bg-primary/8 px-2 text-primary"
        >
          <span class="i-mdi:check-circle-outline mr-1" aria-hidden="true" /> {{ readBadge(article.id) }}
        </span>
        <span class="flex items-center">
          <span class="i-mdi-calendar-month-outline mr-1" /> {{ date.format('YYYY-MM-DD') }}
        </span>
        <template v-if="article.category?.name">
          <span class="mx-1.5">|</span>
          <RouterLink :to="categoryArticlesPath({ id: article.category_id, name: article.category.name })" class="flex items-center transition-colors hover:text-primary">
            <span class="i-mdi-inbox-full mr-1" /> {{ article.category.name }}
          </RouterLink>
        </template>
        <template v-if="article.series">
          <span class="mx-1.5">|</span>
          <RouterLink :to="seriesPagePath(article.series)" class="flex items-center transition-colors hover:text-primary">
            <span class="i-mdi-bookshelf mr-1" /> {{ article.series }}
          </RouterLink>
        </template>
        <template v-for="tag in article.tags" :key="tag.id">
          <span class="mx-1.5">|</span>
          <RouterLink :to="tagArticlesPath(tag)" class="flex items-center transition-colors hover:text-primary">
            <span class="i-mdi-tag-multiple mr-1" /> {{ tag.name }}
          </RouterLink>
        </template>
        <span class="mx-1.5">|</span>
        <span class="flex items-center tabular-nums">
          <span class="i-mdi-book-clock-outline mr-1" /> 约 {{ articleReadingMinutes(article) }} 分钟
        </span>
        <QuickReadLater :article="article" class="ml-1" />
      </div>
      <RouterLink :to="`/article/${article.id}`">
        <h2 class="font-heading text-2xl font-bold leading-snug transition-300 lg:text-4xl group-hover:text-primary">
          {{ article.title }}
        </h2>
      </RouterLink>
      <p class="ell-2 ell-hero text-base color-muted leading-7">
        {{ article.content }}
      </p>
    </div>
  </article>

  <!-- 其余: 日期一列 + 标题摘要 + 小图。和首篇一样放在卡片底上:
       直接铺在页面背景上的列表行, 文字又用次级色, 整块看起来像没加载完的半透明区域 -->
  <article
    v-else
    v-tilt
    class="theme-card theme-card-hover group flex items-center gap-4 p-4 md:gap-6 md:p-5"
    :style="{ '--i': enterIndex }"
  >
    <div class="hidden w-20 shrink-0 text-right md:block">
      <div class="font-heading text-2xl leading-none">
        {{ date.format('MM.DD') }}
      </div>
      <div class="mt-1 text-xs color-muted">
        {{ date.format('YYYY') }}
      </div>
    </div>
    <div class="min-w-0 flex-1 space-y-2">
      <div class="flex flex-wrap items-center text-xs color-muted">
        <span v-if="article.is_top" class="mr-2 flex items-center rounded-full bg-accent/12 px-2 text-main">
          <span class="i-carbon:align-vertical-top mr-1 text-accent" aria-hidden="true" /> 置顶
        </span>
        <span
          v-if="hasReadHistory(article.id)"
          class="mr-2 flex items-center rounded-full bg-primary/8 px-2 text-primary"
        >
          <span class="i-mdi:check-circle-outline mr-1" aria-hidden="true" /> {{ readBadge(article.id) }}
        </span>
        <span class="mr-2 md:hidden">{{ date.format('YYYY-MM-DD') }}</span>
        <RouterLink v-if="article.category?.name" :to="categoryArticlesPath({ id: article.category_id, name: article.category.name })" class="mr-2 transition-colors hover:text-primary">
          {{ article.category.name }}
        </RouterLink>
        <RouterLink v-if="article.series" :to="seriesPagePath(article.series)" class="mr-2 transition-colors hover:text-primary">
          专栏 · {{ article.series }}
        </RouterLink>
        <RouterLink v-for="tag in article.tags" :key="tag.id" :to="tagArticlesPath(tag)" class="mr-2 transition-colors hover:text-primary">
          #{{ tag.name }}
        </RouterLink>
        <span class="tabular-nums">约 {{ articleReadingMinutes(article) }} 分钟</span>
        <QuickReadLater :article="article" />
      </div>
      <RouterLink :to="`/article/${article.id}`">
        <h2 class="font-heading text-xl font-bold leading-snug transition-300 md:text-2xl group-hover:text-primary">
          {{ article.title }}
        </h2>
      </RouterLink>
      <p class="ell-2 text-sm color-muted leading-6">
        {{ article.content }}
      </p>
    </div>
    <RouterLink :to="`/article/${article.id}`" class="hidden w-44 shrink-0 overflow-hidden rounded-lg md:block">
      <img
        class="aspect-video w-full object-cover transition-700 group-hover:scale-105"
        :src="imageUrl(article.img, 640)" :alt="article.title" loading="lazy"
      >
    </RouterLink>
  </article>
</template>

<style scoped>
/* 省略文字最多 N 行 */
.ell-2 {
  display: -webkit-box;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

/* 宽屏的封面故事右侧更宽, 摘要多露一行 */
@media (min-width: 1024px) {
  .ell-hero {
    -webkit-line-clamp: 3;
  }
}
</style>
