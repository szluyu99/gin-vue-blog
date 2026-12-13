<script setup>
import dayjs from 'dayjs'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import QuickReadLater from '@/components/content/QuickReadLater.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { hasReadHistory } from '@/composables/useReadHistory'
import { capabilities } from '@/data'
import { categoryArticlesPath, imageUrl, seriesPagePath, stripMarkdown, tagArticlesPath } from '@/utils'
import { latestOnly } from '@/utils/latest'
import { setFeedLink, setPageMeta } from '@/utils/meta'
import { scrollBehavior } from '@/utils/motion'
import { articleReadingMinutes } from '@/utils/reading'
import { loadPosition } from '@/utils/readingProgress'

const route = useRoute()

// 卡片摘要: 列表接口带正文, 去掉 Markdown 记号后截一段
function excerpt(content) {
  return stripMarkdown(content ?? '').slice(0, 80)
}

// 读到一半的标出进度, 读完了的只标「已读」
function readBadge(id) {
  const percent = loadPosition(id)
  return percent ? `读到 ${percent}%` : '已读'
}

const loading = ref(true)
const articleList = ref([])
// 接口失败和「真的没有文章」要分开: 以前失败也显示「这里还没有文章」
const loadError = ref(false)
const name = ref(route.query.name) // 标题上显示的 标签/分类 名称
// 地址里的分类 / 标签 id 在库里找不到: 和「这个分类下没有文章」不是一回事
const notFound = ref(false)

// 分页: 以前只取第一页, 分类/标签下超过一页的文章没有任何入口能看到
const PAGE_SIZE = 9
// 页码写进地址栏: 刷新、分享、从详情页后退都能回到原来那一页
const current = usePageQuery()
const total = ref(0)
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))

// 错峰入场只在首次进页面时来一次: 翻页时九张卡片一起淡入(delay 全 0),
// 读起来是"整块内容换了一下", 而不是每翻一页都重新演一遍逐个出现
const staggered = ref(true)

watch(current, () => {
  staggered.value = false
  getArticles()
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
})

// 快速翻页时只认最后一次请求, 见 utils/latest.js
const latest = latestOnly()

async function getArticles() {
  const isLatest = latest()
  loading.value = true
  // loadError 留到成功时再清: 失败后点「重新加载」时, 先清掉会让上一页内容
  // 顶着新页码重新出现, 而且没有任何加载提示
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
    loadError.value = false
    articleList.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
    // 地址里的页码超过总页数(手改地址 / 文章被删): 回到最后一页重新取, 不停在空页上
    const last = clampPage(current.value, total.value, PAGE_SIZE)
    if (last !== current.value) {
      current.value = last
    }
  }
  catch (err) {
    console.error(err)
    if (isLatest()) {
      loadError.value = true
    }
  }
  finally {
    if (isLatest()) {
      loading.value = false
    }
  }
}

// ?name= 只用来首屏立刻显示标题, 随后仍从接口确认一次:
// 分享链接可能带着改名前的旧名字, 或者 id 对应的分类已经被删了,
// 只信地址栏的话这两种情况都会一直显示错的名字, 后者还会停在「这里还没有文章」。
async function resolveName() {
  const isCategory = !!route.params.categoryId
  if (!isCategory && !route.params.tagId) {
    return
  }
  const id = route.params.categoryId ?? route.params.tagId
  try {
    const resp = isCategory ? await api.getCategorys() : await api.getTags()
    const found = (resp.data ?? []).find(e => Number(e.id) === Number(id))
    if (found?.name) {
      name.value = found.name
    }
    else {
      // 查得到列表但没有这一项: 分类被删了或编号写错了, 别只显示一个空的「分类 -」
      notFound.value = true
    }
  }
  catch (err) {
    console.error(err)
  }
}

// 标题: 找不到时不拼出「分类 - 」这种半截标题; 名称还没回来时也不留悬空的连字符
// 分类 / 标签的订阅地址: 后端 RSS 支持 category_id / tag_id, 只输出该范围的文章
// 范围订阅只有后端能现生成; 演示站 / 静态站不给一个点过去 404 的入口
const feedHref = computed(() => {
  if (!capabilities.scopedFeed) {
    return ''
  }
  if (route.params.categoryId) {
    return `/rss.xml?category_id=${route.params.categoryId}`
  }
  if (route.params.tagId) {
    return `/rss.xml?tag_id=${route.params.tagId}`
  }
  return ''
})

// 订阅自动发现: 当前页的订阅地址写进 <link rel=alternate>, 离开时改回全站。
// 标题用分类 / 标签的真实名字 (「后端订阅」), 名字还没回来时才退回「分类订阅」
watch([feedHref, name], ([href, label]) => {
  if (!capabilities.scopedFeed) {
    return
  }
  const title = label || route.meta?.title
  setFeedLink(href || '/rss.xml', title ? `${title}订阅` : 'RSS')
}, { immediate: true })
onBeforeUnmount(() => capabilities.scopedFeed && setFeedLink('/rss.xml'))

const pageTitle = computed(() => {
  if (notFound.value) {
    return `${route.meta?.title}不存在`
  }
  return name.value ? `${route.meta?.title} - ${name.value}` : route.meta?.title
})

// 标题/描述跟着分类或标签名走, 分享和搜索结果里不会出现「分类 - undefined」
watch([name, notFound], ([val, missing]) => {
  if (missing) {
    setPageMeta({ title: `${route.meta?.title}不存在`, robots: 'noindex,follow' })
    return
  }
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
    :title="pageTitle" label="article_list"
  >
    <!-- 和首页一致的编辑式列表: 左侧日期、中间标题摘要、右侧小图。
         行放在主题卡片底上, 直接铺在页面背景上、文字又用次级色时, 整块像半透明的未加载区域 -->
    <div v-if="!loadError" class="space-y-5">
      <!-- 只看这个分类 / 标签的读者可以直接订阅, 不用回全站 RSS 里翻 -->
      <div v-if="feedHref && !notFound" class="flex justify-end">
        <a
          :href="feedHref"
          class="flex items-center gap-1 text-sm color-muted transition-colors hover:text-primary"
          :aria-label="`订阅${name || route.meta?.title}的 RSS`"
        >
          <span class="i-mdi:rss" aria-hidden="true" /> RSS
        </a>
      </div>
      <article
        v-for="(article, idx) of articleList"
        :key="article.id"
        v-tilt
        class="theme-card theme-card-hover card-enter group flex items-center gap-4 p-4 md:gap-6 md:p-5"
        :style="{ '--i': staggered ? idx : 0 }"
      >
        <div class="hidden w-20 shrink-0 text-right md:block">
          <div class="font-heading text-2xl leading-none tabular-nums">
            {{ dayjs(article.created_at).format('MM.DD') }}
          </div>
          <div class="mt-1 text-xs color-muted tabular-nums">
            {{ dayjs(article.created_at).format('YYYY') }}
          </div>
        </div>
        <div class="min-w-0 flex-1 space-y-2">
          <div class="flex flex-wrap items-center text-xs color-muted">
            <span class="mr-2 tabular-nums md:hidden">{{ dayjs(article.created_at).format('YYYY-MM-DD') }}</span>
            <span
              v-if="hasReadHistory(article.id)"
              class="mr-2 flex items-center rounded-full bg-primary/8 px-2 text-primary"
            >
              <span class="i-mdi:check-circle-outline mr-1" aria-hidden="true" /> {{ readBadge(article.id) }}
            </span>
            <RouterLink v-if="article.category?.name" :to="categoryArticlesPath({ id: article.category_id, name: article.category.name })" class="mr-2 transition-colors hover:text-primary">
              {{ article.category.name }}
            </RouterLink>
            <RouterLink v-if="article.series" :to="seriesPagePath(article.series)" class="mr-2 transition-colors hover:text-primary">
              专栏 · {{ article.series }}
            </RouterLink>
            <RouterLink v-for="tag of article.tags" :key="tag.id" :to="tagArticlesPath(tag)" class="mr-2 transition-colors hover:text-primary">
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
          <p class="line-clamp-2 text-sm color-muted leading-6">
            {{ excerpt(article.content) }}
          </p>
        </div>
        <RouterLink :to="`/article/${article.id}`" class="hidden w-44 shrink-0 overflow-hidden rounded-lg md:block">
          <img v-fade-image :src="imageUrl(article.img, 640)" :alt="article.title" loading="lazy" class="aspect-video w-full object-cover transition-700 group-hover:scale-105">
        </RouterLink>
      </article>
    </div>
    <!-- 分页 -->
    <div v-if="!loadError && pageCount > 1" class="mt-8 flex justify-center">
      <UPagination v-model:page="current" :page-count="pageCount" />
    </div>
    <!-- 加载失败: 和「真的没有文章」分开, 给一个重试入口 -->
    <LoadFailed v-if="loadError" :loading="loading" @retry="getArticles" />
    <!-- 分类 / 标签本身不存在: 给个出口, 别让人对着「这里还没有文章」猜 -->
    <div v-else-if="notFound" class="py-16 text-center">
      <p class="text-lg font-bold">
        这个{{ route.meta?.title }}不存在
      </p>
      <p class="mt-2 text-sm color-muted">
        可能已经被删除，或者地址里的编号写错了。
      </p>
      <RouterLink :to="route.params.categoryId ? '/categories' : '/tags'" class="mt-4 inline-block text-primary transition-opacity hover:opacity-80">
        查看全部{{ route.meta?.title }}
      </RouterLink>
    </div>
    <!-- 空列表提示: 以前没有数据时页面是一片空白 -->
    <UEmpty
      v-else-if="!loading && !articleList.length"
      icon="i-mdi:file-document-outline" title="这里还没有文章"
    />
  </BannerPage>
</template>
