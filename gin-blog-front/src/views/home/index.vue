<script setup>
// 无限轮播图
import InfiniteLoading from 'v3-infinite-loading'

import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import api from '@/api'
import AppFooter from '@/components/layout/AppFooter.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import { readHistoryItems } from '@/composables/useReadHistory'
import { useAppStore } from '@/store'
import { stripMarkdown } from '@/utils'
import { setPageMeta } from '@/utils/meta'
import { scrollBehavior } from '@/utils/motion'
import { openRandomArticle } from '@/utils/random-article'
import { loadPosition } from '@/utils/readingProgress'
import ArticleCard from './components/ArticleCard.vue'
import FeaturedCard from './components/FeaturedCard.vue'
import HomeBanner from './components/HomeBanner.vue'
import HomeSkeleton from './components/HomeSkeleton.vue'
import SiteInfoCard from './components/SiteInfoCard.vue'
import TalkingCarousel from './components/TalkingCarousel.vue'

const appStore = useAppStore()
const router = useRouter()

// 首页底部的「随便逛逛」: 请求在途时忽略连点, 免得一次打开好几篇
const randomizing = ref(false)
async function openRandom() {
  if (randomizing.value) {
    return
  }
  randomizing.value = true
  try {
    await openRandomArticle(router)
  }
  finally {
    randomizing.value = false
  }
}

// 首页的分享摘要用站点名和站点简介; 配置是异步来的, 拿到后再补一次。
// 分享卡片没有图时多数平台只显示一行文字, 用首页横幅封面(没有就头像)补上
const shareImage = computed(() => appStore.pageList.find(e => e.label === 'home')?.cover
  || appStore.blogConfig.website_avatar
  || '')
watch([() => appStore.blogConfig, shareImage], ([config, image]) => {
  if (config?.website_name) {
    setPageMeta({
      title: config.website_name,
      description: config.website_intro || '',
      image,
    })
  }
}, { immediate: true, deep: true })

const articleList = ref([])
const loading = ref(false)
// 首屏失败: 不能只剩一片空白, 也不该让无限加载继续往下翻
const loadError = ref(false)

// 首页版式: 第 1 篇做封面故事, 第 2~3 篇做两栏小封面, 其余走紧凑列表。
// 随无限加载增长, 新文章不断补进后两段, 版式只取决于位置, 不需要额外接口
const featured = computed(() => articleList.value.slice(1, 3))
const rest = computed(() => articleList.value.slice(3))

// 最近读了一半的一篇: 首页顶部给一个继续阅读入口。
// 刚读完一篇时最新的那条已经没有进度了, 不能就此不显示 ——
// 往前找最近一条仍在可续读范围内的文章, 读完或没开始的不算
const history = readHistoryItems()
const resume = computed(() => {
  for (const item of history.value) {
    const percent = loadPosition(item.id)
    if (percent) {
      return { id: item.id, title: item.title, percent }
    }
  }
  return null
})

// 一页 8 条: 5 条太少, 一屏放得下 2~3 张卡片, 往下滚几下就要再请求一次,
// 每次都要等一小会儿, 滚动看着就是一顿一顿的
const params = reactive({ page_size: 8, page_num: 1 })

// 追加一页, 返回这页拿到几条
// 追加在途: 错误插槽里的「重试」不限制连点, 两次同页请求会把条目翻倍
let appending = false

async function appendPage() {
  appending = true
  try {
    const resp = await api.getArticles(params)
    const list = resp.data?.page_data ?? []
    // 去重: 同一页即使被追加了两次, 也不会出现重复卡片
    const loaded = new Set(articleList.value.map(e => e.id))
    articleList.value.push(
      ...list
        .filter(e => !loaded.has(e.id))
        .map(e => ({ ...e, content: stripMarkdown(e.content) })),
    )
    params.page_num++
    return list.length
  }
  finally {
    appending = false
  }
}

// 首屏那次加载的 promise, 供无限加载等待
let firstLoad = null

async function getArticlesInfinite($state) {
  try {
    // 首屏还没回来就先等它: 之前是用 !loading.value 直接跳过, 但跳过时
    // 一个 $state.* 都没调, 组件会一直停在 loading 状态, 要等下一次相交才恢复
    await firstLoad
    // 已有追加在途时不再发一次, 由那次请求负责 $state.loaded / error
    if (appending) {
      return
    }
    const count = await appendPage()
    count ? $state.loaded() : $state.complete()
  }
  catch {
    $state.error()
  }
}

async function loadFirstPage() {
  loading.value = true
  // loadError 留到成功再清: 重试时先清掉会让失败提示闪没, 页面中间只剩
  // 一个「加载中」的空列表
  firstLoad = appendPage()
    .then(() => {
      loadError.value = false
    })
    .catch((err) => {
      console.error(err)
      loadError.value = true
    })
    .finally(() => (loading.value = false))
  await firstLoad
}

onMounted(loadFirstPage)

function backTop() {
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
}
</script>

<template>
  <!-- 首页封面图 -->
  <HomeBanner />
  <!-- 内容 -->
  <!-- margin-top 要跳过整屏高的封面图(封面是 absolute, 不占文档流)。
       窄屏下留 12px 就够: 手机上封面正文只占中间一小条, 底部本来就空着一大片,
       再加 30px 看着像内容掉队了 -->
  <div class="after-hero mx-auto mb-8 max-w-[1230px] flex flex-col justify-center px-3">
    <div class="grid grid-cols-12 gap-4">
      <!-- 左半部分 -->
      <div class="col-span-12 lg:col-span-9 space-y-5">
        <!-- 上次读到一半的文章: 回到首页也能接着看, 不用去翻历史 -->
        <RouterLink
          v-if="resume"
          :to="`/article/${resume.id}`"
          class="theme-card theme-card-hover flex items-center gap-3 p-3"
          data-resume
        >
          <span class="i-mdi:book-open-page-variant-outline text-2xl text-primary" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="block text-xs color-muted">继续上次阅读 · 读到 {{ resume.percent }}%</span>
            <span class="block truncate font-medium">{{ resume.title }}</span>
            <!-- 进度条比只写百分比更直观, 一眼看出还剩多少 -->
            <span class="mt-1.5 block h-1 overflow-hidden rounded-full bg-primary/10" aria-hidden="true">
              <span
                class="block h-full rounded-full bg-primary/70"
                :style="{ width: `${resume.percent}%` }"
                data-resume-bar
              />
            </span>
          </span>
          <span class="i-mdi:chevron-right shrink-0 color-muted" aria-hidden="true" />
        </RouterLink>
        <!-- 说说轮播 -->
        <!-- --i 是入场错峰的序号, 见 styles/animate.css 的 card-enter。
             顺序由页面决定, 所以写在这里而不是各个组件里 -->
        <TalkingCarousel :style="{ '--i': 0 }" />
        <!-- 新站还没有文章: 不能只剩一个「没有更多文章啦」 -->
        <UEmpty
          v-if="!loading && !loadError && !articleList.length"
          icon="i-mdi:post-outline" title="还没有发布文章"
          description="博主还没写第一篇，先去说说或归档看看。"
          data-empty="no-article"
        />
        <!-- 首屏还没回来: 先按文章卡片的版式占位, 内容到了再替换 -->
        <HomeSkeleton v-if="loading && !articleList.length && !loadError" />
        <!-- 文章列表: 封面故事 + 两栏小封面 + 紧凑列表 -->
        <ArticleCard v-if="articleList.length" :article="articleList[0]" :idx="0" />
        <div v-if="featured.length" class="grid gap-5 md:grid-cols-2">
          <FeaturedCard v-for="(item, idx) in featured" :key="item.id" :article="item" :idx="idx + 1" />
        </div>
        <div v-if="rest.length" class="space-y-5">
          <ArticleCard v-for="(item, idx) in rest" :key="item.id" :article="item" :idx="idx + 3" />
        </div>
        <!-- 无限加载 -->
        <!-- min-h: 占位高度固定, 否则 loading / 完成提示切换时这一行会跳一下 -->
        <!-- distance: 提前 600px 就开始取下一页, 等滚到底才发请求必然会看到等待 -->
        <!-- firstload=false: 首屏由 onMounted 负责, 不让组件挂载时再打一次 -->
        <div class="min-h-10 f-c-c">
          <LoadFailed v-if="loadError && !articleList.length" title="文章没加载出来" :loading="loading" @retry="loadFirstPage" />
          <InfiniteLoading
            v-else
            class="mt-2 lg:mt-5"
            :distance="600"
            :firstload="false"
            @infinite="getArticlesInfinite"
          >
            <template #spinner>
              <!-- role=status: 读屏用户滚动到底部继续加载时能听到状态变化 -->
              <span class="animate-pulse text-xl" role="status">
                加载中…
              </span>
            </template>
            <template #complete>
              <span class="flex gap-2 color-muted">
                没有更多文章啦!
                <button class="flex items-center" @click="backTop">
                  点击回到顶部 <span class="i-mdi:arrow-up-bold-box ml-1 inline-block text-xl" />
                </button>
              </span>
            </template>
            <!-- 默认错误插槽是英文的 Oops something went wrong! / retry -->
            <template #error="{ retry }">
              <span class="flex items-center gap-2 color-muted">
                文章没加载出来
                <button type="button" class="text-primary hover:underline" @click="retry">
                  点此重试
                </button>
              </span>
            </template>
          </InfiniteLoading>
        </div>
        <!-- 不知道看哪篇时交给骰子: 和工具条上的入口共用同一段随机逻辑 -->
        <button
          v-if="articleList.length"
          type="button"
          class="random-walk group w-full flex items-center gap-4 border-2 border-color-divider rounded-xl border-dashed bg-surface/60 p-4 text-left transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-60"
          :disabled="randomizing"
          data-random-walk
          @click="openRandom"
        >
          <span
            class="i-mdi:dice-multiple-outline text-2xl text-primary transition-transform duration-300"
            :class="randomizing ? 'animate-spin' : 'group-hover:rotate-12 group-hover:scale-110'"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1">
            <span class="block text-base font-bold">{{ randomizing ? '正在挑一篇…' : '不知道看什么？' }}</span>
            <span class="block text-sm color-muted">让骰子带你随便逛逛</span>
          </span>
          <span class="i-mdi:arrow-right text-xl text-primary transition-transform group-hover:translate-x-1" aria-hidden="true" />
        </button>
      </div>
      <!-- 侧边信息: 窄屏下也要能看到, 所以占满一行落到文章流下方, 而不是整列隐藏 -->
      <div class="col-span-12 lg:col-span-3">
        <!-- sticky 只在宽屏有意义: 窄屏它在文章流下面, 悬浮反而会挡住内容 -->
        <div class="lg:sticky lg:top-5">
          <SiteInfoCard :style="{ '--i': 0 }" />
        </div>
      </div>
    </div>
  </div>
  <!-- 底部 -->
  <AppFooter />
</template>
