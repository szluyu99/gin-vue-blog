<script setup>
import dayjs from 'dayjs'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import { hasReadHistory } from '@/composables/useReadHistory'
import { capabilities } from '@/data'
import { useAppStore } from '@/store'
import { imageUrl } from '@/utils'
import { latestOnly } from '@/utils/latest'
import { setFeedLink, setPageMeta } from '@/utils/meta'
import { loadPosition } from '@/utils/readingProgress'

// 读到一半的标出进度, 读完的只标「已读」
function readBadge(id) {
  const percent = loadPosition(id)
  return percent ? `读到 ${percent}%` : '已读'
}

const route = useRoute()
const { pageList } = storeToRefs(useAppStore())

// 专栏页以前借用分类页的封面; 现在支持单独配置, 老部署的数据库里还没有
// label=series 的记录, 退回分类封面, 升级后页面不会突然只剩渐变底色
const coverLabel = computed(() =>
  pageList.value.some(e => e.label === 'series') ? 'series' : 'category',
)

// 地址上用 ?name= 而不是路径参数: 专栏名里可能有斜杠、空格等字符
const name = computed(() => String(route.query.name ?? '').trim())

// 单专栏 RSS 由后端生成, mock 演示站点过去是 404
const showFeed = capabilities.scopedFeed

const loading = ref(true)
const loadError = ref(false)
const seriesList = ref([])
const detail = ref({ name: '', articles: [] })

// 服务端返回的专栏名可能和地址里的写法不同 (大小写 / 空格), 优先用服务端的
const displayName = computed(() => detail.value.name || name.value)

// 本专栏已经读过几篇: 系列从头读时能看出还剩多少
const readCount = computed(() => detail.value.articles.filter(item => hasReadHistory(item.id)).length)

// 路由只给了「专栏」这个通用标题: 打开某个专栏时补上名字、简介和带 name 的 canonical。
// 查询串是页面标识, 不能让默认的 canonical 把它丢掉, 否则所有专栏都被当成 /series 的重复页
watch([name, () => detail.value.name], () => {
  const n = displayName.value
  if (!n) {
    setPageMeta({ title: '专栏', description: '按专栏顺序阅读系列文章' })
    return
  }
  setPageMeta({
    title: `专栏 - ${n}`,
    description: `${n} 专栏里的系列文章`,
    // 用 URLSearchParams 编码空格为 +, 和后端 sitemap / 爬虫快照里的 canonical 一字不差
    canonical: `/series?${new URLSearchParams({ name: n })}`,
  })
}, { immediate: true })

// 订阅地址: 和后端 sitemap / RSS self 链接一样用 URLSearchParams,
// 空格编码成 +, 同一个专栏不会出现两种写法
function seriesFeedHref(series) {
  return `/rss.xml?${new URLSearchParams({ series })}`
}

// RSS 自动发现: 单专栏页写当前系列的订阅地址, 回到专栏列表或离开时改回全站
// 没有范围订阅的构建 (演示站 / 静态站) 不动页面上的声明, 全站订阅由启动时统一处理
watch([name, () => detail.value.name], () => {
  if (!showFeed) {
    return
  }
  const n = displayName.value
  if (n) {
    setFeedLink(seriesFeedHref(n), `${n}订阅`)
    return
  }
  setFeedLink('/rss.xml')
}, { immediate: true })
onBeforeUnmount(() => showFeed && setFeedLink('/rss.xml'))

// 同一页内快速切换专栏时只认最后一次请求: A 的结果晚于 B 回来会盖掉 B 的文章,
// 标题 / meta 却是 B, 页面内容和地址对不上, 见 utils/latest.js
const latest = latestOnly()

async function load() {
  const isLatest = latest()
  loading.value = true
  // loadError 只在成功时清: 重试过程中先清会闪出空状态
  try {
    if (name.value) {
      const resp = await api.getSeriesPage(name.value)
      if (!isLatest()) {
        return
      }
      detail.value = {
        name: resp.data?.name ?? name.value,
        articles: resp.data?.articles ?? [],
      }
      seriesList.value = []
    }
    else {
      const resp = await api.getSeriesList()
      if (!isLatest()) {
        return
      }
      seriesList.value = resp.data ?? []
      detail.value = { name: '', articles: [] }
    }
    loadError.value = false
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

onMounted(load)
// 同一个路由内从「全部专栏」切到某个专栏时组件不会重建
watch(name, load)
</script>

<template>
  <BannerPage :loading="loading" title="专栏" :label="coverLabel" card>
    <LoadFailed v-if="loadError" :loading="loading" @retry="load" />
    <template v-else-if="name">
      <div class="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 class="font-heading text-xl font-bold">
          {{ detail.name || name }}
        </h2>
        <span class="text-sm color-muted tabular-nums">
          <template v-if="readCount">
            已读 {{ readCount }} / {{ detail.articles.length }} 篇
          </template>
          <template v-else>
            {{ detail.articles.length }} 篇
          </template>
        </span>
      </div>
      <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
        <RouterLink to="/series" class="inline-flex items-center gap-1 text-sm text-primary hover:underline">
          <span class="i-mdi:arrow-left" aria-hidden="true" />全部专栏
        </RouterLink>
        <a
          v-if="showFeed"
          :href="seriesFeedHref(detail.name || name)"
          type="application/rss+xml"
          class="inline-flex items-center gap-1 text-sm color-muted transition-opacity hover:text-main hover:opacity-80"
        >
          <span class="i-mdi:rss" aria-hidden="true" />订阅本专栏
        </a>
      </div>
      <!-- 按专栏序号排好的阅读顺序, 序号让读者知道从哪篇开始 -->
      <ol class="space-y-3">
        <li v-for="(item, index) in detail.articles" :key="item.id">
          <RouterLink
            :to="`/article/${item.id}`"
            class="group theme-card theme-card-hover flex items-start gap-4 p-3"
          >
            <span class="w-8 shrink-0 text-center text-lg text-primary tabular-nums">{{ index + 1 }}</span>
            <img
              v-if="item.img"
              v-fade-image
              :src="imageUrl(item.img, 240)"
              :alt="item.title"
              loading="lazy"
              class="h-14 w-20 shrink-0 rounded object-cover"
            >
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium group-hover:text-primary">{{ item.title }}</span>
              <span v-if="item.desc" class="line-clamp-2 mt-1 block text-sm color-muted">{{ item.desc }}</span>
              <span class="mt-1 block text-xs color-muted">
                {{ dayjs(item.created_at).format('YYYY-MM-DD') }}
                <span v-if="hasReadHistory(item.id)" class="ml-2 inline-flex items-center text-primary">
                  <span class="i-mdi:check-circle mr-0.5 text-sm" aria-hidden="true" /> {{ readBadge(item.id) }}
                </span>
              </span>
            </span>
          </RouterLink>
        </li>
      </ol>
      <UEmpty
        v-if="!loading && !detail.articles.length"
        icon="i-mdi:bookshelf" title="这个专栏还没有公开文章" compact
      />
    </template>
    <template v-else>
      <p class="text-center text-muted">
        共 {{ seriesList.length }} 个专栏
      </p>
      <ul class="grid grid-cols-1 mt-6 gap-4 lg:grid-cols-3 sm:grid-cols-2">
        <li v-for="item of seriesList" :key="item.name">
          <RouterLink
            :to="{ path: '/series', query: { name: item.name } }"
            class="group theme-card theme-card-hover flex items-center gap-3 p-3"
          >
            <img
              v-if="item.cover"
              v-fade-image
              :src="imageUrl(item.cover, 240)"
              :alt="item.name"
              loading="lazy"
              class="h-12 w-16 shrink-0 rounded object-cover"
            >
            <span v-else class="h-12 w-16 shrink-0 rounded bg-primary/10" aria-hidden="true" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-lg group-hover:text-primary">{{ item.name }}</span>
              <span class="text-xs color-muted">{{ item.count }} 篇</span>
            </span>
            <span class="i-mdi:chevron-right shrink-0 text-xl color-muted" aria-hidden="true" />
          </RouterLink>
        </li>
      </ul>
      <UEmpty
        v-if="!loading && !seriesList.length"
        icon="i-mdi:bookshelf" title="还没有专栏" description="后台给文章填上相同的专栏名就会出现在这里。" compact
      />
    </template>
  </BannerPage>
</template>
