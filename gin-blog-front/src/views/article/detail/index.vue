<script setup>
import { useWindowScroll, useWindowSize, watchThrottled } from '@vueuse/core'
import dayjs from 'dayjs'
import { marked } from 'marked'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'

import BannerCover from '@/components/BannerCover.vue'
import Comment from '@/components/comment/Comment.vue'
import ContentImageZoom from '@/components/content/ContentImageZoom.vue'
import AppFooter from '@/components/layout/AppFooter.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UDrawer from '@/components/ui/UDrawer.vue'
import USkeleton from '@/components/ui/USkeleton.vue'
import { useContentImageZoom } from '@/composables/useContentImageZoom'
import { recordReadHistory } from '@/composables/useReadHistory'
import { useAppStore, useUserStore } from '@/store'
import { convertImgUrl, stripMarkdown } from '@/utils'
import { enhanceContentImagesInHtml, lazyLoadImagesInHtml, wrapWideTablesInHtml } from '@/utils/article-content'
import { addCopyButtons } from '@/utils/code-block'
import { decorateExternalLinks } from '@/utils/external-links'
import { highlightCodeBlocks } from '@/utils/highlight'
import { latestOnly } from '@/utils/latest'
import { typesetMath } from '@/utils/mathjax'
import { absoluteUrl, setPageMeta } from '@/utils/meta'
import { scrollBehavior } from '@/utils/motion'
import { clearPosition, loadPosition, savePosition } from '@/utils/readingProgress'
import { sanitizeHtml } from '@/utils/sanitize'
import BannerInfo from './components/BannerInfo.vue'
import Catalogue from './components/Catalogue.vue'
import Copyright from './components/Copyright.vue'
import Favorite from './components/Favorite.vue'
import Forward from './components/Forward.vue'
import HotList from './components/HotList.vue'
import LastNext from './components/LastNext.vue'

import LatestList from './components/LatestList.vue'
import ReadLater from './components/ReadLater.vue'
import Recommend from './components/Recommend.vue'

import Reward from './components/Reward.vue'
import SeriesNav from './components/SeriesNav.vue'
import 'highlight.js/styles/a11y-dark.css'

const route = useRoute()
const router = useRouter()
// 后端 g.ErrResourceNotExist
const RESOURCE_NOT_EXIST = 6002
const appStore = useAppStore()
const userStore = useUserStore()
const { imageZoom, handleContentClick, handleContentKeydown } = useContentImageZoom()

const data = ref({
  id: 0,
  title: '',
  content: '',
  created_at: '',
  updated_at: '',
  like_count: 0,
  is_favorite: false,
  favorite_count: 0,
  view_count: 0,
  comment_count: 0,
  img: '',
  newest_articles: [],
  tags: [],
  category: {},
  next_article: {},
  last_article: {},
  recommend_articles: [],
})

// 页头的评论数和评论区保持同步: 子组件拉完评论、发完评论都会回传顶级评论总数,
// 不用等下次刷新文章接口
function onCommentCountChange(count) {
  data.value.comment_count = count
}

// 没填摘要的文章: 分享卡片和搜索结果里至少带一段正文开头, 不能只剩一行标题。
// 详情里的 content 已经是解析后的 HTML: 先去掉代码块 (和列表摘要同口径),
// 再按 stripMarkdown 的规则去标签、折叠空白
function articleDescription(article) {
  if (article.desc) {
    return article.desc
  }
  const text = (article.content ?? '').replace(/<pre[\s\S]*?<\/pre>/gi, ' ')
  return stripMarkdown(text).slice(0, 120)
}

// JSON-LD: 让搜索引擎把详情页识别成文章, 并给出「首页 > 分类 > 文章」的面包屑
function articleStructuredData(article) {
  const site = appStore.blogConfig ?? {}
  const siteName = site.website_name || import.meta.env.VITE_APP_TITLE
  const avatar = absoluteUrl(convertImgUrl(site.website_avatar || ''))
  const tags = (article.tags ?? []).map(tag => tag.name).filter(Boolean)
  const siteUrl = window.location.origin
  const url = siteUrl + window.location.pathname
  const cover = absoluteUrl(article.img)

  const posting = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    'headline': article.title,
    'description': articleDescription(article),
    'image': cover ? [cover] : undefined,
    'datePublished': article.created_at,
    'dateModified': article.updated_at || article.created_at,
    'author': { '@type': 'Person', 'name': site.website_author || siteName },
    'publisher': {
      '@type': 'Organization',
      'name': siteName,
      'logo': avatar ? { '@type': 'ImageObject', 'url': avatar } : undefined,
    },
    'mainEntityOfPage': { '@type': 'WebPage', '@id': url },
    'url': url,
    'keywords': tags.length ? tags : undefined,
    'articleSection': article.category?.name,
    'inLanguage': 'zh-CN',
  }

  // 面包屑: 搜索结果里能显示出文章在站点里的层级; 分类页本身就是可访问的列表页
  const crumbs = [
    { '@type': 'ListItem', 'position': 1, 'name': '首页', 'item': `${siteUrl}/` },
  ]
  if (article.category?.id) {
    crumbs.push({
      '@type': 'ListItem',
      'position': 2,
      'name': article.category.name,
      'item': `${siteUrl}/categories/${article.category.id}`,
    })
  }
  crumbs.push({
    '@type': 'ListItem',
    'position': crumbs.length + 1,
    'name': article.title,
    'item': url,
  })

  return [
    posting,
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': crumbs },
  ]
}

// 分享元信息和结构化数据一起更新, 站点配置晚到时就靠 watch 再补一次
function applyArticleMeta() {
  const article = data.value
  if (!article.title) {
    return
  }
  setPageMeta({
    title: `${article.title} - ${import.meta.env.VITE_APP_TITLE}`,
    description: articleDescription(article),
    image: article.img || '',
    type: 'article',
    // 标签名做关键词, 比分类更能描述文章内容
    keywords: (article.tags ?? []).map(tag => tag.name).filter(Boolean).join(','),
    publishedTime: article.created_at,
    modifiedTime: article.updated_at,
    section: article.category?.name || '',
    articleTags: (article.tags ?? []).map(tag => tag.name).filter(Boolean),
    structuredData: articleStructuredData(article),
  })
}

// 文章内容
const previewRef = ref(null)
const loading = ref(true)
// 网络错误 / 5xx: 留在页面上给一个重试入口, 不能只是一片空白
const loadError = ref(false)
// 上次读到的百分比, null 表示不提示
const resumedAt = ref(null)
// 已经提示过「上次读到」的文章 id: 登录 / 退出会重新拉一次文章,
// 用户这时已经在读了, 不能把提示再弹一遍
let resumedFor = ''
// 当前文章 id: 进度写入用它, 不读实时的 route.params ——
// 节流写入有 trailing 延迟, 切到别的文章后再触发会把 A 的进度记到 B 上
const currentId = ref(route.params.id)
// 窄屏没有侧边栏, 目录放进抽屉里
const tocOpen = ref(false)

// 专注阅读: 收起侧栏、桌宠、悬浮工具条和手机底栏, 正文限宽居中。
// 偏好存在本地, 下次打开文章仍然生效
const READING_KEY = 'gvb_reading_mode'
function preferReading() {
  try {
    return localStorage.getItem(READING_KEY) === '1'
  }
  catch {
    return false
  }
}
const readingMode = ref(preferReading())
// 专注模式下工具条被收起, 字号入口跟着移到右上角
const FONT_SIZE_LABELS = { s: '小', m: '中', l: '大' }
const fontLabel = computed(() => FONT_SIZE_LABELS[appStore.fontSize] ?? '中')
function syncReadingMode() {
  document.documentElement.classList.toggle('reading-mode', readingMode.value)
  try {
    localStorage.setItem(READING_KEY, readingMode.value ? '1' : '0')
  }
  catch {
    // 隐私模式下写不进去, 本次仍然按当前选择生效
  }
}
function toggleReadingMode() {
  readingMode.value = !readingMode.value
}
watch(readingMode, syncReadingMode)
onMounted(() => syncReadingMode())
onBeforeUnmount(() => document.documentElement.classList.remove('reading-mode'))

// 站点配置(作者、头像)是异步加载的, 比文章晚回来时补一次结构化数据
watch(() => appStore.blogConfig, applyArticleMeta, { deep: true })

// 首屏是否已经带着登录态拉过详情。强刷时资料加载完成 (userId '' → 真实 id)
// 不是换账号, 不能把 onMounted 的请求再发一遍并把结果丢掉。
// 但旧 cookie 失效 / 重新登录会推进登录代际: 那次请求拿到的是匿名状态,
// 代际对不上时必须补拉, 否则收藏按钮一直是错的
let loadedWithSession = false
let loadedEpoch = null

// 登录 / 退出会重新拉文章, 和切文章、点重试也可能同时在途: 只认最后一次
const latest = latestOnly()

// silent: 登录 / 退出触发的补拉, 只刷新收藏状态。不能把正文换成骨架屏 ——
// 文章消失时文档瞬间变矮, 浏览器会把正在读的滚动位置夹到别处; 失败也保留旧内容
async function loadArticle({ silent = false } = {}) {
  const isLatest = latest()
  if (!silent) {
    loading.value = true
  }
  // 这次请求属于哪个登录代际 / 是否带着登录态: 请求在途时资料晚回来
  // (userId '' → 真实 id) 不该再发一次; 途中登录态被重置或本来就是匿名
  // 请求, 则要补拉
  loadedEpoch = userStore.authEpoch
  loadedWithSession = userStore.loggedIn
  // loadError 只在成功时清: 失败后点「重新加载」时先清掉, 请求回来前
  // 会把旧内容当成新结果重新显示, 而且没有任何加载提示
  try {
    const resp = await api.getArticleDetail(route.params.id)
    if (!isLatest()) {
      return
    }
    if (!resp.data) {
      loadError.value = true
      return
    }
    loadError.value = false
    // 后端这些字段可能是 null(未分类、没有上一篇、没有推荐), 子组件里直接取 .length / .name,
    // 所以在这里统一退化成默认值, 而不是把 resp.data 整个盖上去
    data.value = {
      ...data.value,
      ...resp.data,
      tags: resp.data.tags ?? [],
      newest_articles: resp.data.newest_articles ?? [],
      recommend_articles: resp.data.recommend_articles ?? [],
      category: resp.data.category ?? {},
      last_article: resp.data.last_article ?? {},
      next_article: resp.data.next_article ?? {},
      // marked 解析 markdown 文本, 正文为空时不能直接丢给 marked
      // 解析结果必须消毒: markdown 里可以直接写 HTML, marked 不做任何过滤
      // 图片懒加载要在交给 v-html 之前补上, 插进文档后再补就晚了
      content: wrapWideTablesInHtml(enhanceContentImagesInHtml(lazyLoadImagesInHtml(sanitizeHtml(await marked.parse(resp.data.content ?? '', { async: true }))))),
    }
    // 最近阅读: 只记 id / 标题 / 封面, 存在本地, 不登录也能用
    recordReadHistory(data.value)
    // 分享到微信/Twitter 和搜索引擎的结果: 纯前端只能运行时写 meta
    applyArticleMeta()
    await nextTick()
    // 代码块加「复制」按钮: 只是插几个按钮, 很轻, 先补上
    addCopyButtons(previewRef.value)
    // 站外链接统一新窗口打开, 切断 window.opener
    decorateExternalLinks(previewRef.value)
    // 正文已经进 DOM, 先撤掉骨架让首屏画出来; 逐块高亮和 MathJax(约 1MB,
    // 走 jsdelivr) 放到画完之后再做 —— 以前整篇正文要等它们跑完才显示,
    // 有公式的文章在慢网络下会空白好几秒
    loading.value = false
    scheduleContentEnhancements(isLatest)
    // 上次读到一半才提示, 刚点进来就跳到中间会让人以为文章丢了开头。
    // 只在本次进入文章后第一次加载时提示: 登录 / 退出触发的重新拉取
    // 不能把用户刚关掉的提示又弹出来
    currentId.value = route.params.id
    const id = String(route.params.id)
    if (resumedFor !== id) {
      resumedFor = id
      resumedAt.value = loadPosition(id)
    }
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    console.error(err)
    // 这次没拿到用户态的文章: 资料随后才回来时按新会话补拉一次
    loadedWithSession = false
    // 后台刷新失败不该把正在读的文章换成错误页: 正文和滚动位置都还在,
    // 收藏状态保持旧值即可
    if (silent) {
      return
    }
    // 文章不存在 / 私密 / 在回收站: 跳 404, 别停在一个空白的详情页上
    if (err?.code === RESOURCE_NOT_EXIST) {
      router.replace('/404')
    }
    else {
      loadError.value = true
    }
  }
  finally {
    if (isLatest()) {
      loading.value = false
    }
  }
}

/*
首屏画完之后再做的高亮 / 公式:
- 浏览器空闲时执行, 超时 1s 兜底, 不影响滚动和点击;
- 用户已经切到别的文章 / 点重试后这次任务作废, 不能把旧正文再处理一遍;
- MathJax 内部已经兜住加载失败, 这里不用再等它。
*/
function scheduleContentEnhancements(isLatest) {
  const run = () => {
    if (!isLatest() || !previewRef.value) {
      return
    }
    // 有代码块才加载 highlight.js (第一次约 95KB, 之后走缓存)
    highlightCodeBlocks(previewRef.value).catch(err => console.error(err))
    // 正文里有公式才加载 MathJax
    typesetMath(data.value.content)
  }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 1000 })
  }
  else {
    setTimeout(run, 0)
  }
}

onMounted(loadArticle)

// is_favorite / favorite_count 是按当前登录用户返回的: 登录、退出或换账号后
// 要重新拉一次, 否则收藏按钮沿用上一个账号的状态, 点一下还会把收藏数算错
watch(() => userStore.userId, (id, prevId) => {
  // 强刷时资料才加载出来 ('' → 真实 id): 首屏请求在途或已经带着同一代际
  // 登录态拉成功, 不是换账号; 旧 cookie 被作废 / 重新登录后代际对不上, 必须补拉
  if (!prevId && id && loadedWithSession && loadedEpoch === userStore.authEpoch) {
    return
  }
  if (route.params.id) {
    // 后台补拉: 正文已经在页面上, 不闪骨架、失败也不换错误页
    loadArticle({ silent: true })
  }
})

/*
刷新文章页时浏览器会恢复上次的滚动位置, 这会把目录的 #小节 定位盖掉。
详情页自己管滚动: 有 hash 就停在那一节, 没有就从头开始。
*/
let scrollRestorationBefore = null
onMounted(() => {
  if ('scrollRestoration' in window.history) {
    scrollRestorationBefore = window.history.scrollRestoration
    window.history.scrollRestoration = 'manual'
  }
})
onBeforeUnmount(() => {
  // 让在途的文章请求失效: 卸载后晚到的响应还会写 meta / 跳 404,
  // 用户已经去了别的页面, 不能被旧文章改标题或踢走
  latest()
  if (scrollRestorationBefore !== null) {
    window.history.scrollRestoration = scrollRestorationBefore
    scrollRestorationBefore = null
  }
})

// 阅读进度: 顶部细线, 按滚动位置占可滚动高度的比例
const { y } = useWindowScroll()
const { height: windowHeight } = useWindowSize()
const readProgress = computed(() => {
  // y 必须在提前 return 之前读: 首屏正文还没渲染完时页面撑不出滚动条,
  // 一旦先 return 就没把 y 记成依赖, 之后滚动也不会重算, 进度条会永远停在 0
  const scrolled = y.value
  const total = document.documentElement.scrollHeight - windowHeight.value
  if (total <= 0) {
    return 0
  }
  return Math.min(100, Math.max(0, (scrolled / total) * 100))
})

/*
阅读位置: 滚动时把进度记在本地, 下次进来在正文上方提示一句。
节流 1 秒写一次, 不用每帧都写 localStorage。
*/
watchThrottled(readProgress, (percent) => {
  if (!loading.value)
    savePosition(currentId.value, percent)
}, { throttle: 1000 })

function resumeReading() {
  const total = document.documentElement.scrollHeight - windowHeight.value
  window.scrollTo({ top: Math.max(0, (total * resumedAt.value) / 100), behavior: scrollBehavior() })
  resumedAt.value = null
}

function dismissResume() {
  clearPosition(currentId.value)
  resumedAt.value = null
}

// 太久没更新的文章给个提示: 技术文章过期得快, 免得读者照着老内容踩坑
const STALE_DAYS = 90
const staleDays = computed(() => {
  if (!data.value.updated_at) {
    return 0
  }
  const days = Math.floor((Date.now() - new Date(data.value.updated_at).getTime()) / 86400000)
  return days >= STALE_DAYS ? days : 0
})

// 封面图是真正的 <img>(BannerCover), 和首页一样做滚动视差、优先加载;
// 请求失败 / 没有封面时露出渐变底色, 不会只剩一块黑底
const bannerGradient = 'linear-gradient(135deg, rgb(var(--c-primary)), rgb(var(--c-accent)))'
const styleVal = computed(() => ({ '--banner-fallback': bannerGradient }))
</script>

<template>
  <!-- 阅读进度 -->
  <div
    class="fixed inset-x-0 top-0 z-999 h-[3px] from-primary to-accent bg-gradient-to-r print:hidden"
    :style="{ width: `${readProgress}%`, transition: 'width .1s linear' }"
  />
  <!-- 头部 -->
  <div :style="styleVal" class="banner-scene banner-overlay banner-fade-down absolute inset-x-0 top-0 h-[360px] f-c-c lg:h-[400px]">
    <BannerCover :src="data.img" />
    <BannerInfo v-if="!loading && !loadError" :article="data" />
  </div>
  <!-- 主体内容: 地标 role 由 App.vue 外层统一提供, 这里不能再套 <main> -->
  <div class="flex-1">
    <div v-if="loadError" class="mx-auto mb-10 mt-[380px] max-w-[600px] px-4 lg:mt-[440px]">
      <div class="card-view p-6">
        <LoadFailed title="文章没加载出来" :loading="loading" @retry="loadArticle" />
      </div>
    </div>
    <div v-else class="article-main card-fade-up grid grid-cols-12 mx-auto mb-3 mt-[380px] gap-4 px-1 lg:mt-[440px] lg:max-w-[1200px]">
      <!-- 文章主体: 专注阅读时占满整行, 并把正文限在舒服的行宽里 -->
      <div
        class="card-view col-span-12 mx-2 pt-7 lg:mx-0"
        :class="readingMode ? 'lg:col-span-12 lg:mx-auto lg:max-w-[860px]' : 'lg:col-span-9'"
      >
        <!-- 打印用的抬头: 横幅是封面叠白字, 纸面上背景图不输出, 标题会消失 -->
        <div v-if="!loading" class="print-only">
          <h1>{{ data.title }}</h1>
          <p>
            {{ dayjs(data.created_at).format('YYYY-MM-DD') }}
            <span v-if="data.category?.name"> · {{ data.category.name }}</span>
          </p>
        </div>
        <!-- 文章内容 -->
        <!-- 上次读到一半: 提示继续阅读, 不自动跳, 免得想从头读的人莫名停在中间 -->
        <div
          v-if="resumedAt !== null"
          class="mb-5 flex flex-wrap items-center gap-3 border border-line rounded bg-surface-soft px-4 py-2 text-sm lg:mx-10 print:hidden"
        >
          <span class="i-mdi:bookmark-outline text-base text-accent" aria-hidden="true" />
          <span>上次读到 {{ resumedAt }}%</span>
          <button type="button" class="btn-primary px-3 py-1 text-sm" @click="resumeReading">
            继续阅读
          </button>
          <button type="button" class="ml-auto color-muted hover:text-main" aria-label="不再提示阅读位置" @click="dismissResume">
            <span class="i-mdi:close" aria-hidden="true" />
          </button>
        </div>
        <!-- 老文章提示 -->
        <div
          v-if="!loading && staleDays"
          class="mb-6 flex items-center gap-2 border-b border-line pb-3 text-sm color-muted lg:mx-10"
        >
          <span class="i-mdi:clock-outline text-base" aria-hidden="true" />
          本文最后更新于 {{ staleDays }} 天前，部分内容可能已经过时。
        </div>
        <!-- 专注阅读入口: 进正文前先能看到, 开启后右上角常驻退出按钮 -->
        <div v-if="!loading && !readingMode" class="mb-2 flex justify-end lg:mx-10 print:hidden">
          <button
            type="button"
            class="flex items-center gap-1 border border-line rounded-full px-3 py-1 text-sm color-muted hover:text-primary"
            :aria-pressed="false"
            @click="toggleReadingMode"
          >
            <span class="i-mdi:book-open-page-variant-outline" aria-hidden="true" />
            专注阅读
          </button>
        </div>
        <!-- 正文回来之前先按文章版式占位: 空的点赞 / 收藏 / 上下篇会在数据到位时
             一起长出来, 页面会明显跳一下 -->
        <div v-if="loading" class="lg:mx-10" data-article-skeleton>
          <USkeleton :rows="8" />
        </div>
        <!-- 用 v-show 而不是 v-else: loadArticle 在 loading 复位之前就要通过
             previewRef 给代码块挂复制按钮, 元素必须已经在 DOM 里 -->
        <article
          v-show="!loading"
          ref="previewRef"
          class="article-content max-w-none prose prose-truegray lg:mx-10 dark:prose-invert"
          @click="handleContentClick"
          @keydown="handleContentKeydown"
          v-html="data.content"
        />
        <!-- 版权声明 -->
        <Copyright v-if="!loading" :article="data" class="my-5 lg:mx-5" />
        <!-- 标签、转发 -->
        <Forward v-if="!loading" :tag-list="data.tags" :content="data.content" :speech-rate="appStore.speechRate" class="mb-6 lg:mx-5 print:hidden" />
        <!-- 同专栏文章: 读系列时常要接着看下一/上一篇 -->
        <SeriesNav
          v-if="data.series"
          :series="data.series"
          :articles="data.series_articles ?? []"
          :current-id="data.id"
          class="mb-10 lg:mx-5 print:hidden"
        />
        <!-- 点赞、打赏、收藏 -->
        <div v-if="!loading" class="mb-10 flex flex-wrap items-center justify-center gap-3 print:hidden">
          <Reward
            :article-id="data.id"
            :like-count="data.like_count"
          />
          <Favorite :article-id="data.id" :is-favorite="data.is_favorite" :favorite-count="data.favorite_count" />
          <ReadLater :article="data" />
        </div>
        <!-- 上一篇、下一篇 -->
        <LastNext
          v-if="!loading"
          :last-article="data.last_article"
          :next-article="data.next_article"
          class="lg:mx-5 print:hidden"
        />
        <!-- 推荐文章 -->
        <Recommend
          v-if="!loading"
          :recommend-list="data.recommend_articles"
          class="mt-7 lg:mx-5 print:hidden"
        />
        <!-- 分隔线 -->
        <hr class="my-10 border-0 border-t border-divider lg:mx-5 print:hidden">
        <!-- 文章评论 -->
        <Comment id="comments" :type="1" class="scroll-mt-20 lg:mx-5 print:hidden" @count-change="onCommentCountChange" />
      </div>
      <!-- 文章侧边栏: 专注阅读时整列收起 -->
      <div v-if="!readingMode" class="article-sidebar col-span-0 lg:col-span-3">
        <div class="sticky top-5 hidden lg:block space-y-4">
          <!-- 目录 -->
          <!-- TODO: v-if 的方法不太好, 想办法解决父组件接口获取数据, 子组件渲染问题 -->
          <Catalogue v-if="!loading" :preview-ref="previewRef" />
          <!-- 热门文章 -->
          <HotList />
          <!-- 最新文章 -->
          <LatestList :article-list="data.newest_articles" />
        </div>
      </div>
    </div>
  </div>
  <!-- 底部 -->
  <footer>
    <AppFooter />
  </footer>

  <!-- 专注阅读: 右上角常驻字号与退出按钮, 滚到正文深处也能操作 -->
  <div v-if="readingMode" class="fixed right-4 top-16 z-50 flex items-center gap-2 print:hidden">
    <button
      type="button"
      class="flex items-center gap-1 border border-line rounded-full bg-surface/95 px-3 py-1.5 text-sm shadow-md backdrop-blur"
      :aria-label="`切换阅读字号，当前${fontLabel}`"
      @click="appStore.cycleFontSize()"
    >
      <span class="i-mdi:format-size" aria-hidden="true" />
      字号·{{ fontLabel }}
    </button>
    <button
      type="button"
      class="flex items-center gap-1 border border-line rounded-full bg-surface/95 px-3 py-1.5 text-sm shadow-md backdrop-blur"
      :aria-pressed="true"
      @click="toggleReadingMode"
    >
      <span class="i-mdi:book-open-page-variant-outline" aria-hidden="true" />
      退出专注
    </button>
  </div>

  <!-- 目录抽屉: 手机上侧边栏本来就不显示; 专注阅读时宽屏侧栏也收起, 同样给一个入口 -->
  <button
    v-if="!loading"
    class="article-toc-trigger fixed bottom-44 left-4 z-30 btn-primary px-4 py-2 text-sm shadow-lg"
    :class="readingMode ? '' : 'lg:hidden'"
    aria-haspopup="dialog"
    aria-controls="article-toc"
    @click="tocOpen = true"
  >
    <span class="i-fa-solid:list-ul" />目录
  </button>
  <UDrawer id="article-toc" v-model="tocOpen" aria-label="文章目录" placement="left" :width="280">
    <div class="p-4">
      <div class="mb-3 flex items-center justify-between">
        <span class="font-bold">文章目录</span>
        <button class="h-8 w-8 flex items-center justify-center rounded hover-bg-primary/10" aria-label="关闭目录" @click="tocOpen = false">
          <span class="i-mdi:close text-lg" />
        </button>
      </div>
      <Catalogue v-if="!loading" :preview-ref="previewRef" hide-header @navigate="tocOpen = false" />
    </div>
  </UDrawer>

  <!-- 正文图片放大层: 点击正文里的图片查看原图 -->
  <ContentImageZoom ref="imageZoom" />
</template>
