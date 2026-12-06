<script setup>
import dayjs from 'dayjs'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { imageUrl, stripMarkdown } from '@/utils'
import { latestOnly } from '@/utils/latest'
import { setPageMeta } from '@/utils/meta'

const route = useRoute()

// 卡片摘要: 列表接口带正文, 去掉 Markdown 记号后截一段
function excerpt(content) {
  return stripMarkdown(content ?? '').slice(0, 80)
}

const loading = ref(true)
const articleList = ref([])
const name = ref(route.query.name) // 标题上显示的 标签/分类 名称

// 分页: 以前只取第一页, 分类/标签下超过一页的文章没有任何入口能看到
const PAGE_SIZE = 9
const current = ref(1)
const total = ref(0)
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))

// 错峰入场只在首次进页面时来一次: 翻页时九张卡片一起淡入(delay 全 0),
// 读起来是"整块内容换了一下", 而不是每翻一页都重新演一遍逐个出现
const staggered = ref(true)

watch(current, () => {
  staggered.value = false
  getArticles()
  window.scrollTo({ behavior: 'smooth', top: 0 })
})

// 快速翻页时只认最后一次请求, 见 utils/latest.js
const latest = latestOnly()

async function getArticles() {
  const isLatest = latest()
  loading.value = true
  // 失败时 loading 也要复位, 否则页面卡在加载态; data 为空也不能让列表变成 null
  try {
    const resp = await api.getArticles({
      category_id: route.params.categoryId,
      tag_id: route.params.tagId,
      page_num: current.value,
      page_size: PAGE_SIZE,
    })
    if (!isLatest()) {
      return
    }
    articleList.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
  }
  catch (err) {
    console.error(err)
  }
  finally {
    if (isLatest()) {
      loading.value = false
    }
  }
}

// 直接打开 /categories/:id 或 /tags/:id 时不带 ?name=, 从列表接口补名称
async function resolveName() {
  if (name.value || (!route.params.categoryId && !route.params.tagId)) {
    return
  }
  const id = route.params.categoryId ?? route.params.tagId
  try {
    const resp = route.params.categoryId ? await api.getCategorys() : await api.getTags()
    name.value = (resp.data ?? []).find(e => String(e.id) === String(id))?.name ?? ''
  }
  catch (err) {
    console.error(err)
  }
}

// 标题/描述跟着分类或标签名走, 分享和搜索结果里不会出现「分类 - undefined」
watch(name, (val) => {
  if (!val) {
    return
  }
  setPageMeta({
    title: `${route.meta?.title} - ${val}`,
    description: `${val} 相关的文章`,
  })
}, { immediate: true })

onMounted(() => {
  resolveName()
  getArticles()
})
</script>

<template>
  <!-- 骨架屏只在首屏(手里还没有任何数据时)显示。翻页时列表已经有内容,
       本地请求几十毫秒就回来, 再闪一次骨架反而更晃 -->
  <BannerPage
    :loading="loading && !articleList.length"
    :title="`${route.meta?.title} - ${name}`" label="article_list"
  >
    <div class="grid grid-cols-12 gap-4">
      <div v-for="(article, idx) of articleList" :key="article.id" class="col-span-12 lg:col-span-4 md:col-span-6">
        <!-- 卡片: card-enter 见 styles/animate.css, --i 用来错峰入场 -->
        <div
          class="theme-card theme-card-hover card-enter group overflow-hidden pb-2"
          :style="{ '--i': staggered ? idx : 0 }"
        >
          <!-- 图片 -->
          <div class="overflow-hidden bg-surface-soft">
            <RouterLink :to="`/article/${article.id}`">
              <img :src="imageUrl(article.img, 640)" :alt="article.title" loading="lazy" class="h-[220px] w-full object-cover transition-700 group-hover:scale-105">
            </RouterLink>
          </div>
          <!-- 内容 -->
          <div>
            <div class="space-y-1.5">
              <!-- 标题 -->
              <RouterLink :to="`/article/${article.id}`">
                <p class="font-heading inline-block px-3 pt-2 font-bold transition-colors hover:text-primary">
                  {{ article.title }}
                </p>
              </RouterLink>
              <!-- 摘要: 和首页卡片一致, 让列表页不用点进去也能判断内容 -->
              <p class="line-clamp-2 min-h-10 px-3 text-sm color-muted">
                {{ excerpt(article.content) }}
              </p>
              <div class="flex justify-between px-3">
                <!-- 发布日期 -->
                <span class="flex items-center">
                  <span class="i-mdi:clock-outline mr-1" />
                  <span> {{ dayjs(article.created_at).format('YYYY-MM-DD') }} </span>
                </span>
                <!-- 分类 -->
                <RouterLink :to="`/categories/${article.category_id}?name=${article.category?.name}`">
                  <div class="flex items-center text-main transition-300 hover:text-primary">
                    <span class="i-ic:outline-bookmark mr-1" />
                    <span> {{ article.category?.name }} </span>
                  </div>
                </RouterLink>
              </div>
            </div>
            <!-- divider -->
            <div class="my-2 h-0.5 bg-surface-soft" />
            <!-- 标签 -->
            <div class="px-3 space-x-1.5">
              <RouterLink v-for="tag of article.tags" :key="tag.id" :to="`/tags/${tag.id}?name=${tag.name}`">
                <span class="inline-block cursor-pointer rounded-full bg-primary/12 px-2.5 py-0.5 text-xs text-primary transition-all hover:bg-primary hover:text-on-primary">
                  {{ tag.name }}
                </span>
              </RouterLink>
            </div>
          </div>
        </div>
      </div>
    </div>
    <!-- 分页 -->
    <div v-if="pageCount > 1" class="mt-8 flex justify-center">
      <UPagination v-model:page="current" :page-count="pageCount" />
    </div>
    <!-- 空列表提示: 以前没有数据时页面是一片空白 -->
    <div v-if="!loading && !articleList.length" class="py-20 text-center color-muted">
      这里还没有文章
    </div>
  </BannerPage>
</template>
