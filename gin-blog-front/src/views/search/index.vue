<script setup>
import dayjs from 'dayjs'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UCardListSkeleton from '@/components/ui/UCardListSkeleton.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { usePopularTags } from '@/composables/usePopularTags'
import { hasReadHistory } from '@/composables/useReadHistory'
import { categoryArticlesPath, tagArticlesPath } from '@/utils'
import { latestOnly } from '@/utils/latest'
import { FIELD_LIMITS } from '@/utils/limits'
import { setPageMeta } from '@/utils/meta'
import { scrollBehavior } from '@/utils/motion'
import { loadPosition } from '@/utils/readingProgress'
import { sanitizeHtml } from '@/utils/sanitize'
import { addHistory, clearHistory, loadHistory, removeHistory } from '@/utils/searchHistory'

const route = useRoute()
const router = useRouter()

const PAGE_SIZE = 10
// 读到一半的文章标出进度, 读完的只标「已读」
function readBadge(id) {
  const percent = loadPosition(id)
  return percent ? `读到 ${percent}%` : '已读'
}
const keyword = ref('')
const input = ref('')
const list = ref([])
const total = ref(0)
// 页码写进地址栏: 刷新、分享、从详情页后退都能回到原来那一页
const page = usePageQuery()
const loading = ref(false)
const loadError = ref(false)
// 最近搜索: 和搜索弹窗共用同一份 localStorage, 两边搜过的词都能看到
const history = ref(loadHistory())
// 分类 / 标签 / 专栏筛选: 地址里没有对应参数就是不限
const categories = ref([])
const categoryId = ref('')
const tags = ref([])
const tagId = ref('')
const seriesList = ref([])
const series = ref('')
// 排序: 空为相关度, new 为最新发布
const sort = ref('')
// 发布日期范围: 空为不限, 起止都含当天
const dateFrom = ref('')
const dateTo = ref('')

/*
空闲状态给一个起点: 没有搜索历史的新访客, 页面上只有一句「输入关键字开始搜索」。
热门标签和搜索弹窗共用一份(带缓存), 这里只取前 12 个。
*/
const { tags: popularTags, load: loadPopularTags } = usePopularTags(12)
// 只有空闲状态需要它; 带关键字进来时不白拉一次。
// 这个 watch 先于地址同步跑, 所以要看地址里有没有 keyword, 不能只看当前值。
watch(keyword, (value) => {
  if (!value && !route.query.keyword) {
    loadPopularTags()
  }
}, { immediate: true })

// 筛选项只用于下拉, 拉不到就不显示, 不能挡搜索。
// 没有关键字时筛选行根本不渲染: 首次真正搜索时再拉, 空闲访问少两个请求
let filtersLoaded = false
async function loadFilters() {
  if (filtersLoaded) {
    return
  }
  filtersLoaded = true
  const results = await Promise.allSettled([api.getCategorys(), api.getTags(), api.getSeriesList()])
  const [categoryResp, tagResp, seriesResp] = results
  if (categoryResp.status === 'fulfilled') {
    categories.value = categoryResp.value.data ?? []
  }
  else {
    console.error(categoryResp.reason)
    categories.value = []
  }
  if (tagResp.status === 'fulfilled') {
    tags.value = tagResp.value.data ?? []
  }
  else {
    console.error(tagResp.reason)
    tags.value = []
  }
  if (seriesResp.status === 'fulfilled') {
    seriesList.value = seriesResp.value.data ?? []
  }
  else {
    console.error(seriesResp.reason)
    seriesList.value = []
  }
  // 有接口失败时允许下一次搜索再试: 只认第一次成功的话, 一次网络抖动会让
  // 筛选行在整个访问会话里再也不出现, 也没有任何重试入口
  if (results.some(r => r.status === 'rejected')) {
    filtersLoaded = false
  }
}
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))
// 有会缩小结果集的筛选: 空结果时给一个「清除筛选」的出口
const hasFilters = computed(() => !!(categoryId.value || tagId.value || series.value || dateFrom.value || dateTo.value))
// 手机上的筛选面板默认收起, 桌面用 lg:block 始终展开
const filtersOpen = ref(false)
// 已启用的筛选项个数, 面板收起时挂在「筛选」按钮上
const activeFilterCount = computed(() => [categoryId.value, tagId.value, series.value, dateFrom.value, dateTo.value].filter(Boolean).length)

// 结果条数用 status 区域播报: 列表是局部替换的, 读屏不会自动念出新结果
const resultAnnouncement = computed(() => {
  if (!keyword.value) {
    return ''
  }
  if (loading.value) {
    return '搜索中'
  }
  if (loadError.value) {
    return '搜索失败'
  }
  return total.value > 0 ? `找到 ${total.value} 篇文章` : '没有找到相关文章'
})
// 没有结果时给几个之前搜过的词, 换词比重新想一个更容易; 当前词本身不算
const suggestedHistory = computed(() => history.value.filter(word => word !== keyword.value).slice(0, 5))

// 快速翻页、前进后退换关键字时, 慢回来的旧请求不能盖掉新结果, 见 utils/latest.js
const latest = latestOnly()

async function search() {
  const isLatest = latest()
  if (!keyword.value) {
    list.value = []
    total.value = 0
    loading.value = false
    loadError.value = false
    return
  }
  loading.value = true
  loadError.value = false
  try {
    const resp = await api.searchArticlesPage({
      keyword: keyword.value,
      category_id: Number(categoryId.value) || undefined,
      tag_id: Number(tagId.value) || undefined,
      series: series.value || undefined,
      sort: sort.value || undefined,
      date_from: dateFrom.value || undefined,
      date_to: dateTo.value || undefined,
      page_num: page.value,
      page_size: PAGE_SIZE,
    })
    if (!isLatest()) {
      return
    }
    list.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
    const last = clampPage(page.value, total.value, PAGE_SIZE)
    if (last !== page.value) {
      page.value = last
    }
  }
  catch (err) {
    console.error(err)
    if (isLatest()) {
      loadError.value = true
    }
  }
  finally {
    // 只有最新一次请求能结束 loading
    if (isLatest()) {
      loading.value = false
    }
  }
}

// 中文输入法组词时按回车是在选字, 不能当成提交搜索
const composing = ref(false)

function handleSubmit() {
  if (composing.value) {
    return
  }
  const kw = input.value.trim()
  if (!kw) {
    return
  }
  // 再点一次「搜索」时关键字没变, 地址栏也不会变, watcher 不会触发;
  // 这里直接重搜, 失败了想再试一次不用先改词
  if (kw === keyword.value) {
    search()
    return
  }
  router.push({ path: '/search', query: buildQuery(kw) })
}

// 搜索页的地址参数: 关键字 + 当前分类 / 标签 / 排序 / 日期范围, 翻页和分享都能带上
function buildQuery(kw = keyword.value) {
  return {
    keyword: kw || undefined,
    category_id: categoryId.value || undefined,
    tag_id: tagId.value || undefined,
    series: series.value || undefined,
    sort: sort.value || undefined,
    date_from: dateFrom.value || undefined,
    date_to: dateTo.value || undefined,
  }
}

// 切换筛选时回到第 1 页: 第 3 页的页码在筛选后通常已经没有对应数据
function handleFilterChange() {
  page.value = 1
  router.push({ path: '/search', query: buildQuery() })
}

// 一键清掉分类、标签和日期范围, 保留关键字
function clearFilters() {
  categoryId.value = ''
  tagId.value = ''
  series.value = ''
  dateFrom.value = ''
  dateTo.value = ''
  page.value = 1
  router.push({ path: '/search', query: buildQuery() })
}

// 起止日期填反了就交换, 用户不用先去理解哪个是哪个
function handleDateChange() {
  if (dateFrom.value && dateTo.value && dateFrom.value > dateTo.value) {
    [dateFrom.value, dateTo.value] = [dateTo.value, dateFrom.value]
  }
  handleFilterChange()
}

// 页码变化(点分页、后退)由下面的 watcher 统一发请求, 这里只负责换页和回到顶部
function handlePageChange(value) {
  page.value = value
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
}

// 地址栏的 keyword 是唯一来源: 从搜索弹窗「查看全部」跳进来、浏览器前进后退
// 都靠这个 watcher 同步; category_id / tag_id / series / sort / date_from / date_to 同理
watch(() => [route.query.keyword, route.query.category_id, route.query.tag_id, route.query.series, route.query.sort, route.query.date_from, route.query.date_to], ([value, category, tag, seriesName, order, from, to]) => {
  keyword.value = String(value ?? '').trim()
  input.value = keyword.value
  categoryId.value = String(category ?? '')
  tagId.value = String(tag ?? '')
  series.value = String(seriesName ?? '').trim()
  sort.value = String(order ?? '')
  dateFrom.value = String(from ?? '')
  dateTo.value = String(to ?? '')
  // 独立搜索页也记历史: 以前只有搜索弹窗会记, 在页面里搜完再打开弹窗看不到
  if (keyword.value) {
    history.value = addHistory(keyword.value)
    loadFilters()
  }
  setPageMeta({
    title: keyword.value ? `搜索：${keyword.value}` : '搜索',
    description: keyword.value ? `搜索「${keyword.value}」找到的相关文章` : '搜索站内文章',
    // 搜索结果页没有收录价值, 别让搜索引擎把 ?keyword= 的无限组合都抓一遍
    robots: 'noindex,follow',
  })
}, { immediate: true })

// 关键字、页码、分类、标签、专栏、排序、日期任意一个变了就重新搜一次; 新的关键字会把网址里的 page 去掉,
// 页码由 usePageQuery 同步回 1, 几条路径最终都落到这里
watch([keyword, page, categoryId, tagId, series, sort, dateFrom, dateTo], () => search(), { immediate: true })

function useHistory(word) {
  router.push({ path: '/search', query: buildQuery(word) })
}

// 空结果里的换词建议只带关键字: 沿用当前筛选的话很可能还是搜不到
function tryWord(word) {
  router.push({ path: '/search', query: { keyword: word } })
}

/*
按 / 直接聚焦搜索框, 和多数文档站一致。
焦点已经在输入框 / 可编辑区域时不抢, 否则用户想在框里打斜杠会被吞掉;
带了 Cmd/Ctrl/Alt 的组合键也放行, 浏览器快捷键优先。
*/
const searchInput = ref(null)

// 一键清空: 只清输入框的话地址栏还带着旧关键字, 列表不会变
function clearInput() {
  input.value = ''
  searchInput.value?.focus()
  if (keyword.value) {
    router.replace({ path: '/search', query: {} })
  }
}

function isTypingTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function onSlashFocus(event) {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) {
    return
  }
  if (isTypingTarget(event.target)) {
    return
  }
  event.preventDefault()
  searchInput.value?.focus()
}

onMounted(() => document.addEventListener('keydown', onSlashFocus))
onBeforeUnmount(() => document.removeEventListener('keydown', onSlashFocus))

function clearAllHistory() {
  clearHistory()
  history.value = []
}

function removeWord(word) {
  history.value = removeHistory(word)
}
</script>

<template>
  <!-- 顶部导航固定 60px 高且页面没有横幅: 少留一点顶部间距, 输入框会被压在导航下面点不到 -->
  <div class="mx-auto max-w-4xl px-4 pb-8 pt-20">
    <!-- 搜索页只有输入框, 没有标题; 读屏的标题大纲从前面的 h2 开始 -->
    <h1 class="sr-only">
      搜索文章
    </h1>
    <form class="mb-6 flex gap-2" role="search" @submit.prevent="handleSubmit">
      <div class="relative min-w-0 flex-1">
        <input
          ref="searchInput"
          v-model="input"
          :maxlength="FIELD_LIMITS.searchKeyword"
          class="block w-full border-0 rounded-full bg-surface py-2 pl-4 pr-10 text-main outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-primary/60"
          placeholder="输入文章标题或内容，多个词用空格分开"
          aria-label="搜索文章标题或内容"
          autocomplete="off"
          enterkeyhint="search"
          @keydown.esc.prevent="clearInput"
          @compositionstart="composing = true"
          @compositionend="composing = false"
        >
        <!-- 清空后地址栏也回到 /search, 否则旧关键字还在、列表不会变 -->
        <button
          v-if="input"
          type="button"
          class="absolute right-3 top-1/2 h-5 w-5 flex items-center justify-center rounded-full text-muted transition-colors -translate-y-1/2 hover:text-main"
          aria-label="清空搜索词"
          @click="clearInput"
        >
          <span class="i-mdi:close-circle text-lg" aria-hidden="true" />
        </button>
      </div>
      <button
        type="submit"
        class="btn-primary shrink-0 px-5 py-2"
      >
        搜索
      </button>
    </form>
    <!-- 读屏播报搜索结果数量 -->
    <p class="sr-only" role="status" data-search-status>
      {{ resultAnnouncement }}
    </p>

    <!-- 筛选: 手机上先折叠, 结果能早一屏出现; 桌面始终展开。
         按钮上带已启用筛选项的个数, 收起时也知道筛过什么 -->
    <div v-if="keyword" class="mb-3 lg:hidden">
      <button
        type="button"
        data-filter-toggle
        class="w-full flex items-center gap-2 border border-line rounded-full bg-surface px-4 py-2 text-sm"
        :aria-expanded="filtersOpen ? 'true' : 'false'"
        aria-controls="search-filters"
        @click="filtersOpen = !filtersOpen"
      >
        <span class="i-mdi:tune-variant text-base color-muted" aria-hidden="true" />
        <span>筛选</span>
        <span v-if="activeFilterCount" class="rounded-full bg-primary px-1.5 text-xs text-on-primary" data-filter-count>
          {{ activeFilterCount }}
        </span>
        <span
          class="i-mdi:chevron-down ml-auto color-muted transition-transform"
          :class="filtersOpen ? 'rotate-180' : ''"
          aria-hidden="true"
        />
      </button>
    </div>
    <div
      v-if="keyword"
      id="search-filters"
      data-search-filters
      :class="filtersOpen ? 'block' : 'hidden lg:block'"
    >
      <!-- 排序: 有搜索结果时才有意义, 写进地址栏, 翻页和分享都保持 -->
      <div class="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <label for="search-sort" class="color-muted">排序</label>
        <select
          id="search-sort"
          v-model="sort"
          class="border-0 rounded-full bg-surface px-3 py-1.5 text-main outline-none ring-1 ring-line ring-inset focus:ring-2 focus:ring-primary/60"
          @change="handleFilterChange"
        >
          <option value="">
            相关度
          </option>
          <option value="new">
            最新发布
          </option>
        </select>
      </div>

      <!-- 发布日期: 起止都含当天, 留空即不限; 和排序一样写进地址栏 -->
      <div class="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <label for="search-date-from" class="color-muted">发布于</label>
        <input
          id="search-date-from"
          v-model="dateFrom"
          type="date"
          class="border-0 rounded-full bg-surface px-3 py-1.5 text-main outline-none ring-1 ring-line ring-inset focus:ring-2 focus:ring-primary/60"
          @change="handleDateChange"
        >
        <span class="color-muted">至</span>
        <input
          id="search-date-to"
          v-model="dateTo"
          type="date"
          class="border-0 rounded-full bg-surface px-3 py-1.5 text-main outline-none ring-1 ring-line ring-inset focus:ring-2 focus:ring-primary/60"
          @change="handleDateChange"
        >
      </div>

      <!-- 分类 / 标签筛选: 只在拉到了列表时出现, 拉取失败不影响正常搜索;
           地址里带了筛选但列表没拉回来时, 至少保留「清除筛选」出口 -->
      <div class="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <template v-if="categories.length">
          <label for="search-category" class="color-muted">分类</label>
          <select
            id="search-category"
            v-model="categoryId"
            class="border-0 rounded-full bg-surface px-3 py-1.5 text-main outline-none ring-1 ring-line ring-inset focus:ring-2 focus:ring-primary/60"
            @change="handleFilterChange"
          >
            <option value="">
              全部分类
            </option>
            <option v-for="category in categories" :key="category.id" :value="String(category.id)">
              {{ category.name }}
            </option>
          </select>
        </template>
        <template v-if="tags.length">
          <label for="search-tag" class="color-muted">标签</label>
          <select
            id="search-tag"
            v-model="tagId"
            class="border-0 rounded-full bg-surface px-3 py-1.5 text-main outline-none ring-1 ring-line ring-inset focus:ring-2 focus:ring-primary/60"
            @change="handleFilterChange"
          >
            <option value="">
              全部标签
            </option>
            <option v-for="tag in tags" :key="tag.id" :value="String(tag.id)">
              {{ tag.name }}
            </option>
          </select>
        </template>
        <template v-if="seriesList.length">
          <label for="search-series" class="color-muted">专栏</label>
          <select
            id="search-series"
            v-model="series"
            class="border-0 rounded-full bg-surface px-3 py-1.5 text-main outline-none ring-1 ring-line ring-inset focus:ring-2 focus:ring-primary/60"
            @change="handleFilterChange"
          >
            <option value="">
              全部专栏
            </option>
            <option v-for="item in seriesList" :key="item.name" :value="item.name">
              {{ item.name }}
            </option>
          </select>
        </template>
        <button
          v-if="categoryId || tagId || series || dateFrom || dateTo"
          type="button"
          class="ml-auto text-primary hover:underline"
          @click="clearFilters"
        >
          清除筛选
        </button>
      </div>
    </div>

    <!-- 加载中不显示条数: total 还是上一次关键词的结果, 配上新关键词会像在报错。
         0 条时也不显示: 下面已经有「没有找到相关文章」, 再说一句「共找到 0 篇」是重复。
         role=status 让读屏在搜索结果更新后主动播报条数, 不用自己翻回顶部找 -->
    <div v-if="keyword && !loadError && !loading && total > 0" class="mb-4 text-sm color-muted" role="status">
      共找到 {{ total }} 篇与「{{ keyword }}」相关的文章
    </div>

    <!-- 搜索结果是一排主题卡片, 用同版式的骨架占位, 回来时不再整块跳出 -->
    <UCardListSkeleton v-if="loading" label="搜索中" />
    <LoadFailed v-else-if="loadError" @retry="search" />
    <ul v-else-if="list.length" class="space-y-4">
      <li
        v-for="item in list"
        :key="item.id"
        class="theme-card theme-card-hover p-4"
      >
        <RouterLink
          :to="`/article/${item.id}`"
          class="text-lg text-main font-bold hover:text-primary"
        >
          <span v-html="sanitizeHtml(item.title)" />
        </RouterLink>
        <!-- 结果里带上日期和分类: 只有标题和摘要时分不清新旧, 也看不出归属 -->
        <div class="mt-2 flex flex-wrap items-center gap-x-3 text-xs color-muted">
          <span
            v-if="hasReadHistory(item.id)"
            class="flex items-center rounded-full bg-primary/8 px-2 text-primary"
          >
            <span class="i-mdi:check-circle-outline mr-1" aria-hidden="true" /> {{ readBadge(item.id) }}
          </span>
          <span class="tabular-nums">{{ dayjs(item.created_at).format('YYYY-MM-DD') }}</span>
          <RouterLink
            v-if="item.category?.name"
            :to="categoryArticlesPath(item.category)"
            class="transition-colors hover:text-primary"
          >
            {{ item.category.name }}
          </RouterLink>
        </div>
        <!-- 后端已经在正文里插了 <mark>, 这里只做消毒, 不再二次高亮 -->
        <p class="mt-1 text-sm color-muted" v-html="sanitizeHtml(item.content)" />
      </li>
    </ul>
    <!-- 空状态给一个图标和下一步提示: 以前只有一行灰字, 大片留白看起来像页面没加载完 -->
    <UEmpty
      v-else-if="keyword" data-empty="no-result"
      icon="i-mdi:file-search-outline" title="没有找到相关文章"
    >
      <p class="mt-2 text-sm color-muted">
        换个关键字试试，或者 <RouterLink to="/" class="text-primary hover:opacity-80">
          回首页
        </RouterLink> 看看最近的文章
      </p>
      <!-- 分类、标签、日期都可能把结果筛没, 只提示换关键字会让人一直在词上打转 -->
      <button
        v-if="hasFilters"
        type="button"
        class="mt-3 text-primary hover:underline"
        @click="clearFilters"
      >
        清除筛选后重试
      </button>
      <!-- 最近搜过的词: 没结果时直接点一个比重新想词更容易试出东西 -->
      <div v-if="suggestedHistory.length" class="mt-4" data-search-suggestions>
        <p class="text-xs color-muted">
          试试之前搜过的
        </p>
        <div class="mt-2 flex flex-wrap justify-center gap-2">
          <button
            v-for="word in suggestedHistory"
            :key="word"
            type="button"
            class="max-w-full truncate border border-line rounded-full bg-surface-soft px-3 py-1 text-sm transition-colors hover:border-primary/40 hover:bg-primary/8 hover:text-primary"
            @click="tryWord(word)"
          >
            {{ word }}
          </button>
        </div>
      </div>
      <!-- 想不出词时也从标签进: 标签页本身就是一个现成的分类入口 -->
      <div v-if="tags.length" class="mt-4" data-empty-tags>
        <p class="text-xs color-muted">
          或者看看这些标签
        </p>
        <div class="mt-2 flex flex-wrap justify-center gap-2">
          <RouterLink
            v-for="tag in tags.slice(0, 8)"
            :key="tag.id"
            :to="tagArticlesPath(tag)"
            class="max-w-full truncate border border-line rounded-full bg-surface-soft px-3 py-1 text-sm transition-colors hover:border-primary/40 hover:bg-primary/8 hover:text-primary"
          >
            # {{ tag.name }}
          </RouterLink>
        </div>
      </div>
    </UEmpty>
    <div v-else class="space-y-8">
      <!-- 没输入关键字时给出最近搜过的词, 和搜索弹窗共用一份历史 -->
      <div v-if="history.length" class="space-y-2">
        <div class="flex items-center justify-between text-xs color-muted">
          <span>最近搜索</span>
          <button type="button" class="hover:text-primary" @click="clearAllHistory">
            清空
          </button>
        </div>
        <div class="flex flex-wrap gap-2">
          <div
            v-for="word in history"
            :key="word"
            class="max-w-full flex items-center border border-line rounded-full bg-surface-soft pl-3 pr-1 transition-colors hover:border-primary/40"
          >
            <button
              type="button"
              class="max-w-full truncate py-1 text-sm transition-colors hover:text-primary"
              @click="useHistory(word)"
            >
              {{ word }}
            </button>
            <button
              type="button"
              class="h-6 w-6 flex shrink-0 items-center justify-center rounded-full color-muted transition-colors hover:bg-primary/8 hover:text-primary"
              :aria-label="`删除搜索记录：${word}`"
              @click="removeWord(word)"
            >
              <span class="i-mdi:close text-sm" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      <!-- 新访客没有历史, 给几个有文章的标签当入口 -->
      <div v-if="popularTags.length" class="space-y-2" data-popular-tags>
        <div class="text-xs color-muted">
          热门标签
        </div>
        <div class="flex flex-wrap gap-2">
          <RouterLink
            v-for="tag in popularTags"
            :key="tag.id"
            :to="tagArticlesPath(tag)"
            class="max-w-full truncate border border-line rounded-full bg-surface-soft px-3 py-1 text-sm transition-colors hover:border-primary/40 hover:bg-primary/8 hover:text-primary"
          >
            {{ tag.name }}
            <span class="text-xs text-muted">{{ tag.article_count }}</span>
          </RouterLink>
        </div>
      </div>
      <UEmpty
        data-empty="idle"
        icon="i-mdi:magnify" title="输入关键字开始搜索"
        description="搜文章标题或正文，按回车即搜；多个关键字用空格分开，需同时命中"
      />
    </div>

    <!-- 加载中分页数是上一次搜索的, 留着会和骨架一起出现, 像结果已经换了 -->
    <div v-if="!loadError && !loading && pageCount > 1" class="mt-8 flex justify-center">
      <UPagination :page="page" :page-count="pageCount" @update:page="handlePageChange" />
    </div>
  </div>
</template>
