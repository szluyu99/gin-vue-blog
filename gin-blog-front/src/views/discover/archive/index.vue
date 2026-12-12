<script setup>
import dayjs from 'dayjs'
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { hasReadHistory } from '@/composables/useReadHistory'
import { latestOnly } from '@/utils/latest'
import { scrollBehavior } from '@/utils/motion'
import { loadPosition } from '@/utils/readingProgress'

// 读到一半的标出进度, 读完的只标「已读」
function readBadge(id) {
  const percent = loadPosition(id)
  return percent ? `读到 ${percent}%` : '已读'
}

const loading = ref(true)
const loadError = ref(false)
const total = ref(0)
const archiveList = ref([])

// 一页 50 条: 归档条目很轻(只有日期和标题), 一页多放一些翻页次数少
const PAGE_SIZE = 50
// 页码写进地址栏: 刷新、分享、从详情页后退都能回到原来那一页
const current = usePageQuery()
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))

// 点年份跳页时不要滚回顶部: 页加载完后要落到该年第一篇文章, 见 scrollToYear
const pendingYear = ref('')
// 高亮的年份: 默认是当前页第一个分组所在的年份 (页面里可能还有上一年的尾巴),
// 点了年份跳转后以点中的那个为准
const activeYear = ref('')

watch(current, () => {
  activeYear.value = ''
  getArchives()
  if (!pendingYear.value) {
    window.scrollTo({ behavior: scrollBehavior(), top: 0 })
  }
})

// 折叠月份: 归档页一屏放不下好几个月, 收起不看的月份能更快找到目标
const collapsed = reactive(new Set())
function toggleMonth(key) {
  if (collapsed.has(key)) {
    collapsed.delete(key)
  }
  else {
    collapsed.add(key)
  }
}

// 快速翻页时只认最后一次请求, 见 utils/latest.js
const latest = latestOnly()

// 第一个 / 最后一个月份分组是否跨页: 后端按相邻文章判断, 直接打开第 N 页
// (书签、分享、从详情页后退)也准确; 前端自己只能按顺序翻页时猜
const firstMonthContinued = ref(false)
const lastMonthContinued = ref(false)

async function getArchives() {
  const isLatest = latest()
  loading.value = true
  // loadError 只在成功时清: 重试过程中先清掉会让「目前共计 0 篇」「还没有文章」
  // 的空状态闪出来, 翻页失败重试时还会让上一页内容顶着新页码出现
  // 以前失败时 loading 永远停在 true, 页面卡在加载态;
  // resp.data 为空时直接取 .page_data 还会抛
  try {
    const resp = await api.getArchives({
      page_num: current.value,
      page_size: PAGE_SIZE,
    })
    if (!isLatest()) {
      return
    }
    loadError.value = false
    archiveList.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
    firstMonthContinued.value = !!resp.data?.first_month_continued
    lastMonthContinued.value = !!resp.data?.last_month_continued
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
      // 跳年跨页时, 数据到了再滚到该年第一篇文章:
      // 年份的首页只是「包含第一篇的那一页」, 页首往往还是上一年的尾巴
      if (pendingYear.value) {
        const year = pendingYear.value
        pendingYear.value = ''
        if (!loadError.value) {
          activeYear.value = year
          await nextTick()
          scrollToYear(year)
        }
      }
    }
  }
}

// 按年月分组: 归档页的意义就是时间轴, 平铺一长串看不出节奏
// 接口已经按发布时间倒序返回, 所以直接按出现顺序建组, 不用再排一次
const monthGroups = computed(() => {
  const groups = []
  for (const item of archiveList.value) {
    const key = dayjs(item.created_at).format('YYYY-MM')
    const last = groups[groups.length - 1]
    if (last?.key === key) {
      last.items.push(item)
      continue
    }
    groups.push({
      key,
      label: dayjs(item.created_at).format('YYYY 年 M 月'),
      items: [item],
    })
  }
  // 跨页的分组: 第一组和上一页同月就是「续」; 最后一组和下一页同月时
  // 条数只是本页的, 不能当整月总数
  groups.forEach((group, index) => {
    group.continued = index === 0 && firstMonthContinued.value
    group.partial = group.continued || (index === groups.length - 1 && lastMonthContinued.value)
  })
  return groups
})

// 年份入口: 归档一页 50 条, 老文章要翻很多页才能回去; 拉不到就不显示, 不影响归档本身
const years = ref([])
onMounted(async () => {
  getArchives()
  try {
    const resp = await api.getArchiveYears({ page_size: PAGE_SIZE })
    years.value = resp.data ?? []
  }
  catch (err) {
    console.error(err)
    years.value = []
  }
})

watch(monthGroups, (groups) => {
  if (!activeYear.value) {
    activeYear.value = groups[0]?.key.slice(0, 4) ?? ''
  }
}, { immediate: true })

// 月份分组对应的 DOM: 跳年后滚到该年第一组, 而不是页首
const sectionRefs = new Map()
function setSectionRef(el, key) {
  if (el) {
    sectionRefs.set(key, el)
  }
  else {
    sectionRefs.delete(key)
  }
}

function scrollToYear(year) {
  const group = monthGroups.value.find(g => g.key.startsWith(`${year}-`))
  const el = group ? sectionRefs.get(group.key) : null
  el?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
}

// 跳年时把该年被收起的月份重新展开: 否则滚过去只看到一排折叠标题
function expandYear(year) {
  for (const key of [...collapsed]) {
    if (key.startsWith(`${year}-`)) {
      collapsed.delete(key)
    }
  }
}

function jumpToYear(item) {
  expandYear(item.year)
  if (item.page_num === current.value) {
    // 同一页里可能有两年的文章, 直接滚到该年第一组
    activeYear.value = item.year
    scrollToYear(item.year)
    return
  }
  // 页码变化由 watch(current) 拉数据, 拉完再滚到该年
  pendingYear.value = item.year
  current.value = item.page_num
}
</script>

<template>
  <!-- 骨架屏只在首屏显示, 翻页时保留旧内容, 见 article/list 里的同一处说明 -->
  <BannerPage title="归档" label="archive" :loading="loading && !archiveList.length" card>
    <LoadFailed v-if="loadError" :loading="loading" @retry="getArchives" />
    <template v-else>
      <p class="pb-5 text-lg lg:text-2xl">
        <!-- 用 total 而不是 archiveList.length: 后者只是当页条数, 分页后会少报 -->
        目前共计 {{ total }} 篇文章，继续加油！
      </p>

      <!-- 按年跳转: 直接落到该年第一篇文章所在的页, 不用一年年翻 -->
      <div v-if="years.length > 1" class="mb-6 flex flex-wrap gap-2">
        <button
          v-for="item of years"
          :key="item.year"
          type="button"
          class="border rounded-full px-3 py-1 text-sm transition-colors"
          data-year-jump
          :class="activeYear === item.year
            ? 'border-primary/40 bg-primary/8 text-primary'
            : 'border-line bg-surface-soft hover:border-primary/40 hover:text-primary'"
          @click="jumpToYear(item)"
        >
          {{ item.year }} 年
          <span class="text-xs text-muted">{{ item.count }}</span>
        </button>
      </div>

      <section
        v-for="group of monthGroups"
        :key="group.key"
        :ref="el => setSectionRef(el, group.key)"
        class="reveal-view mb-7 scroll-mt-24 last:mb-0"
      >
        <!-- 页面标题是 h1, 月份分组用 h2: 原来直接写 h3, 读屏的标题大纲会断一档 -->
        <h2 class="mb-3 text-lg font-bold">
          <button
            type="button"
            class="w-full flex items-center gap-2 text-left"
            :aria-expanded="!collapsed.has(group.key)"
            :aria-controls="`month-${group.key}`"
            :data-month-toggle="group.key"
            @click="toggleMonth(group.key)"
          >
            <span class="i-mdi:calendar-blank-outline text-primary" />
            {{ group.label }}{{ group.continued ? '（续）' : '' }}
            <span class="text-sm text-muted font-normal">{{ group.partial ? `本页 ${group.items.length} 篇` : `${group.items.length} 篇` }}</span>
            <span
              class="i-mdi:chevron-down ml-auto text-xl transition-transform"
              :class="collapsed.has(group.key) ? '-rotate-90' : ''"
              aria-hidden="true"
            />
          </button>
        </h2>
        <!-- 左侧竖线 + 圆点构成时间轴, 圆点用 ring 描一圈卡片底色, 压在竖线上更干净 -->
        <ul
          v-show="!collapsed.has(group.key)" :id="`month-${group.key}`"
          class="ml-1.5 border-l-2 border-color-divider pl-6 space-y-3"
        >
          <li v-for="item of group.items" :key="item.id" class="relative">
            <span class="absolute left-[-31px] top-2.5 h-2.5 w-2.5 rounded-full bg-primary ring-3 ring-surface" />
            <!-- 原来是 <a @click="router.push()">, 没有 href, 中键新开和复制链接都用不了 -->
            <RouterLink
              :to="`/article/${item.id}`"
              class="flex flex-wrap items-baseline gap-x-3 transition-300 hover:text-primary"
            >
              <span class="text-sm text-muted">{{ dayjs(item.created_at).format('MM-DD') }}</span>
              <span class="lg:text-lg">{{ item.title }}</span>
              <span
                v-if="hasReadHistory(item.id)"
                class="rounded-full bg-primary/8 px-2 text-xs text-primary"
              >
                {{ readBadge(item.id) }}
              </span>
            </RouterLink>
          </li>
        </ul>
      </section>

      <UEmpty
        v-if="!loading && !archiveList.length"
        icon="i-mdi:archive-outline" title="还没有文章" compact
      />

      <div v-if="pageCount > 1" class="mt-10 flex justify-center">
        <UPagination v-model:page="current" :page-count="pageCount" />
      </div>
    </template>
  </BannerPage>
</template>
