<script setup>
import dayjs from 'dayjs'
import { computed, onMounted, reactive, ref, watch } from 'vue'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { hasReadHistory } from '@/composables/useReadHistory'
import { useAppStore, useUserStore } from '@/store'
import { latestOnly } from '@/utils/latest'
import { scrollBehavior } from '@/utils/motion'

/*
我赞过的文章

点赞关系存在服务端的集合里, 这里按公开文章过滤后分页返回; 私密 / 删除的文章
不会出现。列表按发布时间倒序 —— 集合本身不记点赞时间, 不假装按点赞先后排。
*/
const PAGE_SIZE = 20
const appStore = useAppStore()
const userStore = useUserStore()
// 页码写进地址栏: 从文章页后退能回到原来那一页
const current = usePageQuery()
const list = ref([])
const total = ref(0)
const loading = ref(true)
const loadError = ref(false)
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))
// 快速翻页 / 换账号时只认最新一次请求
const latest = latestOnly()
// 在列表里直接取消点赞, 不用点进文章再点一次
const removing = reactive(new Set())

async function unlike(item) {
  if (removing.has(item.id)) {
    return
  }
  removing.add(item.id)
  try {
    // 点赞接口是开关: 赞过的文章再调一次就是取消
    await api.saveLikeArticle(item.id)
    list.value = list.value.filter(entry => entry.id !== item.id)
    total.value = Math.max(0, total.value - 1)
    window.$message?.success('已取消点赞')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    removing.delete(item.id)
  }
}

// 首屏带着哪个账号拉的: 强刷时资料晚一步回来, 同一个账号不重复拉。
// 登录代际用来区分「资料晚到」和「换了账号」, 旧 cookie 失效重新登录后必须补拉
let loadedUserId = null
let loadedEpoch = null
let loadedOk = false

async function getLiked() {
  const isLatest = latest()
  // 没登录时不发请求, 页面给登录入口
  if (!userStore.loggedIn) {
    loading.value = false
    list.value = []
    total.value = 0
    return
  }
  loading.value = true
  loadedUserId = userStore.userId
  loadedEpoch = userStore.authEpoch
  loadedOk = false
  try {
    const resp = await api.getLikedArticles({ page_num: current.value, page_size: PAGE_SIZE })
    if (!isLatest()) {
      return
    }
    loadError.value = false
    loadedOk = true
    list.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
    // 文章被转私密 / 删掉后总数变少, 当前页越界时回到最后一页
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

onMounted(getLiked)

watch(current, () => {
  getLiked()
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
})

// 登录 / 换账号 / 退出: 列表属于具体账号, 不能把上一个账号的留给下一个
watch(() => userStore.userId, (id, prevId) => {
  if (id === loadedUserId) {
    return
  }
  // 强刷时资料才加载出来 ('' → 真实 id), 不是换账号:
  // 首屏已经带着同一代际的登录态在拉或拉成功, 保持这一页, 不重复请求
  if (!prevId && id && loadedEpoch === userStore.authEpoch && (loading.value || loadedOk)) {
    return
  }
  latest()
  list.value = []
  total.value = 0
  loadError.value = false
  const wasFirst = current.value === 1
  current.value = 1
  // 页码本来就在第 1 页时 watch(current) 不会触发, 这里补一次
  if (wasFirst) {
    getLiked()
  }
})
</script>

<template>
  <BannerPage :loading="loading && !list.length" title="我赞过的" label="like">
    <LoadFailed v-if="loadError" title="点赞列表没加载出来" :loading="loading" @retry="getLiked" />
    <template v-else>
      <div v-if="!userStore.loggedIn" class="py-10 text-center">
        <UEmpty icon="i-mdi:thumb-up-outline" title="登录后查看赞过的文章" compact />
        <button type="button" class="the-button mt-4" @click="appStore.setLoginFlag(true)">
          去登录
        </button>
      </div>
      <UEmpty
        v-else-if="!loading && !list.length"
        icon="i-mdi:thumb-up-outline" title="还没有赞过的文章"
        description="在文章页点「点赞」，之后就能在这里找到。"
        compact
      />
      <ul v-else class="divide-y divide-line">
        <li v-for="item in list" :key="item.id" class="flex items-center gap-2 py-3">
          <RouterLink :to="`/article/${item.id}`" class="group min-w-0 flex flex-1 items-baseline gap-3">
            <span class="shrink-0 text-xs color-muted tabular-nums">
              {{ dayjs(item.created_at).format('YYYY-MM-DD') }}
            </span>
            <span class="font-heading min-w-0 flex-1 truncate font-medium transition-colors group-hover:text-primary">
              {{ item.title }}
            </span>
            <span
              v-if="hasReadHistory(item.id)"
              class="shrink-0 rounded-full bg-primary/8 px-2 text-xs text-primary"
            >
              已读
            </span>
            <span class="i-mdi:chevron-right shrink-0 color-muted" />
          </RouterLink>
          <button
            type="button"
            class="shrink-0 text-xs color-muted transition-colors hover:color-red disabled:opacity-60"
            :disabled="removing.has(item.id)"
            :aria-label="`取消点赞：${item.title}`"
            @click="unlike(item)"
          >
            {{ removing.has(item.id) ? '取消中…' : '取消' }}
          </button>
        </li>
      </ul>

      <div v-if="pageCount > 1" class="mt-8 flex justify-center">
        <UPagination :page="current" :page-count="pageCount" @update:page="current = $event" />
      </div>
    </template>
  </BannerPage>
</template>
