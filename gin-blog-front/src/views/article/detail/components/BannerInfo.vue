<script setup>
import dayjs from 'dayjs'
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'

import CountUp from '@/components/ui/CountUp.vue'
import { capabilities } from '@/data'
import { categoryArticlesPath, tagArticlesPath } from '@/utils'
import { scrollBehavior } from '@/utils/motion'
import { petEmit } from '@/utils/pet'
import { readingMinutes } from '@/utils/reading'

const { article } = defineProps({
  article: {},
})

const wordNum = ref(0) // 字数统计
const readTime = ref('') // 阅读时间

onMounted(() => {
  // 统计字数
  wordNum.value = deleteHTMLTag(article.content).length
  // 计算阅读时间: 短文至少算 1 分钟, 否则会显示「0分钟」
  const minutes = readingMinutes(article.content)
  readTime.value = `${minutes}分钟`
  // 告诉桌宠这篇要读多久
  petEmit('article', { minutes })
})

// 删除 HTML 标签
function deleteHTMLTag(str) {
  // 正文可能为空(草稿/导入的文章), 直接对 undefined 调 replace 会抛
  return String(str ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\|*\n/, '')
    .replace(/&nbsp;/gi, ' ')
}

function formatDate(date) {
  return dayjs(date).format('YYYY-MM-DD')
}

// 看完页头想直接说两句: 点评论数滚到评论区, 不用自己往下翻
function goComments() {
  const el = document.getElementById('comments')
  el?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
}
</script>

<template>
  <!-- PC 端显示 -->
  <div class="mx-4 mt-12 hidden text-center text-light lg:block">
    <h1 class="text-3xl">
      {{ article.title }}
    </h1>
    <p class="f-c-c py-2">
      <span class="i-mdi:calendar mr-1 text-lg" /> 发布于 {{ formatDate(article.created_at) }}
      <span class="px-2">|</span>
      <span class="i-mdi:update mr-1 text-lg" /> 更新于 {{ formatDate(article.updated_at) }}
      <template v-if="article.category?.name">
        <span class="px-2">|</span>
        <RouterLink :to="categoryArticlesPath(article.category)" class="f-c-c">
          <span class="i-material-symbols:menu mr-1 text-lg" /> {{ article.category.name }}
        </RouterLink>
      </template>
    </p>
    <div class="f-c-c">
      <span class="i-ic:twotone-text-snippet mr-1 text-lg" /> 字数统计：{{ wordNum }}
      <span class="px-2">|</span>
      <span class="i-mdi:timelapse mr-1 text-lg" /> 阅读时长：{{ readTime }}
      <!-- 静态站的阅读量是导出时的快照, 不会再涨, 不展示 -->
      <template v-if="capabilities.liveStats">
        <span class="px-2">|</span>
        <span class="i-mdi:eye mr-1 text-lg" /> 阅读量：<CountUp :value="article.view_count" />
      </template>
      <!-- 静态站没有评论区, 评论数和「跳到评论区」都没有意义 -->
      <template v-if="capabilities.comment">
        <span class="px-2">|</span>
        <button
          type="button" class="inline-flex items-center transition-colors hover:text-primary"
          aria-label="跳到评论区"
          @click="goComments"
        >
          <span class="i-ic:outline-insert-comment mr-1 text-lg" /> 评论数：{{ article.comment_count }}
        </button>
      </template>
    </div>
  </div>
  <!-- 移动端显示 -->
  <div class="mx-4 mt-12 block text-left text-light lg:hidden space-y-1.5">
    <h1 class="text-2xl">
      {{ article.title }}
    </h1>
    <div class="mb-1 mt-2 flex flex-wrap items-center lg:justify-center">
      <span class="i-mdi:calendar mr-1" /> 发布于 {{ formatDate(article.created_at) }}
      <span class="px-2">|</span>
      <span class="i-mdi:update mr-1" /> 更新于 {{ formatDate(article.updated_at) }}
    </div>
    <!-- flex-wrap: 标签多或名字长时, 不折行会被横幅的 overflow:hidden 从右边裁掉 -->
    <div data-mobile-tags class="flex flex-wrap items-center gap-2">
      <div v-if="article.category?.name" class="f-c-c">
        <RouterLink :to="categoryArticlesPath(article.category)">
          <span class="i-material-symbols:menu mr-1" /> {{ article.category.name }}
        </RouterLink>
      </div>
      <RouterLink v-for="tag of article.tags" :key="tag.id" :to="tagArticlesPath(tag)">
        <span class="border-1px border-blue rounded-xl px-2 py-1 text-sm text-white"> {{ tag.name }} </span>
      </RouterLink>
    </div>
    <div>
      <span class="i-ic:twotone-text-snippet mr-1" /> 字数统计：{{ wordNum }}
      <span class="px-2">|</span>
      <span class="i-mdi:timelapse mr-1" /> 阅读时长：{{ readTime }}
    </div>
    <div>
      <template v-if="capabilities.liveStats">
        <span class="i-mdi:eye mr-1" /> 阅读量：<CountUp :value="article.view_count" />
      </template>
      <template v-if="capabilities.comment">
        <!-- 这一行阅读量在前; 不展示阅读量时评论数打头, 不留悬空的分隔符 -->
        <span v-if="capabilities.liveStats" class="px-2">|</span>
        <button
          type="button" class="inline-flex items-center transition-colors hover:text-primary"
          aria-label="跳到评论区"
          @click="goComments"
        >
          <span class="i-ic:outline-insert-comment mr-1" /> 评论数：{{ article.comment_count }}
        </button>
      </template>
    </div>
  </div>
</template>
