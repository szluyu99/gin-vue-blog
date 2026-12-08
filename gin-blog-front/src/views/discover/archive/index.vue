<script setup>
import dayjs from 'dayjs'
import { computed, onMounted, ref, watch } from 'vue'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { latestOnly } from '@/utils/latest'
import { scrollBehavior } from '@/utils/motion'

const loading = ref(true)
const loadError = ref(false)
const total = ref(0)
const archiveList = ref([])

// 一页 50 条: 归档条目很轻(只有日期和标题), 一页多放一些翻页次数少
const PAGE_SIZE = 50
// 页码写进地址栏: 刷新、分享、从详情页后退都能回到原来那一页
const current = usePageQuery()
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))

watch(current, () => {
  getArchives()
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
})

// 快速翻页时只认最后一次请求, 见 utils/latest.js
const latest = latestOnly()

// 上一页末尾的月份: 只有按顺序翻页时才拿得到(直接打开第 N 页无从得知),
// 下一页开头还是同一个月的话, 标成「（续）」, 不然同一个月会在两页各出现一次
const prevPageLastMonth = ref('')
let loadedPage = 0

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
    // 替换列表之前先记下上一页最后一条: 新列表用来看这个月是否跨页
    const prevLast = archiveList.value[archiveList.value.length - 1]
    const prevPage = loadedPage
    loadError.value = false
    archiveList.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
    loadedPage = current.value
    prevPageLastMonth.value = prevLast && prevPage > 0 && current.value === prevPage + 1
      ? dayjs(prevLast.created_at).format('YYYY-MM')
      : ''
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
  // 跨页的分组: 第一组和上一页同月就是「续」; 最后一组在还有下一页时
  // 不一定结束, 这两种情况下的条数只是本页的, 不能当整月总数
  const morePages = current.value < pageCount.value
  groups.forEach((group, index) => {
    group.continued = index === 0 && group.key === prevPageLastMonth.value
    group.partial = group.continued || (index === groups.length - 1 && morePages)
  })
  return groups
})

onMounted(() => {
  getArchives()
})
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

      <section v-for="group of monthGroups" :key="group.key" class="mb-7 last:mb-0">
        <!-- 页面标题是 h1, 月份分组用 h2: 原来直接写 h3, 读屏的标题大纲会断一档 -->
        <h2 class="mb-3 flex items-center gap-2 text-lg font-bold">
          <span class="i-mdi:calendar-blank-outline text-primary" />
          {{ group.label }}{{ group.continued ? '（续）' : '' }}
          <span class="text-sm text-muted font-normal">{{ group.partial ? `本页 ${group.items.length} 篇` : `${group.items.length} 篇` }}</span>
        </h2>
        <!-- 左侧竖线 + 圆点构成时间轴, 圆点用 ring 描一圈卡片底色, 压在竖线上更干净 -->
        <ul class="ml-1.5 border-l-2 border-color-divider pl-6 space-y-3">
          <li v-for="item of group.items" :key="item.id" class="relative">
            <span class="absolute left-[-31px] top-2.5 h-2.5 w-2.5 rounded-full bg-primary ring-3 ring-surface" />
            <!-- 原来是 <a @click="router.push()">, 没有 href, 中键新开和复制链接都用不了 -->
            <RouterLink
              :to="`/article/${item.id}`"
              class="flex flex-wrap items-baseline gap-x-3 transition-300 hover:text-primary"
            >
              <span class="text-sm text-muted">{{ dayjs(item.created_at).format('MM-DD') }}</span>
              <span class="lg:text-lg">{{ item.title }}</span>
            </RouterLink>
          </li>
        </ul>
      </section>

      <div v-if="!loading && !archiveList.length" class="py-10 text-center text-muted">
        还没有文章
      </div>

      <div v-if="pageCount > 1" class="mt-10 flex justify-center">
        <UPagination v-model:page="current" :page-count="pageCount" />
      </div>
    </template>
  </BannerPage>
</template>
