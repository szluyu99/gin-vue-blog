<script setup>
import dayjs from 'dayjs'
import { computed, onMounted, ref, watch } from 'vue'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { useAppStore, useUserStore } from '@/store'
import { latestOnly } from '@/utils/latest'
import { scrollBehavior } from '@/utils/motion'
import { sanitizeHtml } from '@/utils/sanitize'

const PAGE_SIZE = 10
const appStore = useAppStore()
const userStore = useUserStore()
// 页码写进地址栏: 从某条评论跳进文章再后退, 回到原来那一页
const current = usePageQuery()
const list = ref([])
// 搜索自己的评论: 按文章标题或评论内容过滤, 不写地址栏 (页面本身只对自己可见)
const searchInput = ref('')
const keyword = ref('')
const total = ref(0)
const loading = ref(true)
const loadError = ref(false)
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))

watch(current, () => {
  getComments()
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
})

// 快速翻页 / 换账号时只认最新一次请求
const latest = latestOnly()

async function getComments() {
  const isLatest = latest()
  // 资料还没回来时 userId 是空的, 但接口只认 cookie, 可以先拉
  if (!userStore.loggedIn) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const params = { page_num: current.value, page_size: PAGE_SIZE }
    if (keyword.value) {
      params.keyword = keyword.value
    }
    const resp = await api.getMyComments(params)
    if (!isLatest()) {
      return
    }
    loadError.value = false
    list.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
    // 评论被删到不够这一页时回到最后一页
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

// 搜同一个词再点一次也要重搜; 换词时回第 1 页
function handleSearch() {
  const next = searchInput.value.trim()
  if (next === keyword.value) {
    if (current.value === 1) {
      getComments()
    }
    else {
      current.value = 1
    }
    return
  }
  keyword.value = next
  const wasFirst = current.value === 1
  current.value = 1
  if (wasFirst) {
    getComments()
  }
}

function clearSearch() {
  searchInput.value = ''
  if (!keyword.value) {
    return
  }
  keyword.value = ''
  const wasFirst = current.value === 1
  current.value = 1
  if (wasFirst) {
    getComments()
  }
}

onMounted(getComments)

// 登录 / 换账号 / 退出: 列表属于具体账号, 不能把上一个账号的评论留给下一个
watch(() => userStore.userId, (id) => {
  latest()
  list.value = []
  keyword.value = ''
  searchInput.value = ''
  total.value = 0
  loadError.value = false
  const wasFirst = current.value === 1
  current.value = 1
  if (!id) {
    loading.value = false
    return
  }
  // 页码变了就交给 watch(current) 拉第 1 页; 本来就在第 1 页时它不会触发
  if (wasFirst) {
    getComments()
  }
})
</script>

<template>
  <BannerPage title="我的评论" label="user" :loading="loading && !list.length && !loadError" card>
    <template v-if="!userStore.loggedIn">
      <div class="py-10 text-center space-y-3">
        <p class="color-muted">
          登录后才能查看我的评论
        </p>
        <button class="btn-primary" @click="appStore.setLoginFlag(true)">
          去登录
        </button>
      </div>
    </template>
    <template v-else>
      <form class="mb-4 flex flex-wrap gap-2" role="search" @submit.prevent="handleSearch">
        <input
          v-model="searchInput"
          type="search"
          class="block max-w-sm w-full border-0 rounded-full bg-surface px-4 py-2 text-main outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-primary/60"
          placeholder="搜索文章标题或评论内容..."
          aria-label="搜索文章标题或评论内容"
          autocomplete="off"
        >
        <button type="submit" class="btn-primary shrink-0 px-4 py-2">
          搜索
        </button>
        <button
          v-if="keyword"
          type="button"
          class="shrink-0 px-2 text-sm text-primary hover:underline"
          @click="clearSearch"
        >
          清除
        </button>
      </form>
      <p v-if="!loadError && total > 0" class="pb-4 text-lg">
        共 {{ total }} 条评论
      </p>
      <LoadFailed v-if="loadError" :loading="loading" @retry="getComments" />
      <div v-else-if="list.length" class="space-y-3">
        <article v-for="item of list" :key="item.id" class="theme-card p-4">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <!-- 直接定位到文章里的这条评论, 不用在评论区自己找 -->
            <RouterLink
              :to="`/article/${item.topic_id}?comment=${item.id}`"
              class="min-w-0 truncate font-medium transition-colors hover:text-primary"
            >
              {{ item.article_title }}
            </RouterLink>
            <span class="shrink-0 text-xs color-muted tabular-nums">
              {{ dayjs(item.created_at).format('YYYY-MM-DD HH:mm') }}
            </span>
          </div>
          <span v-if="item.parent_id" class="mt-1 inline-block rounded-full bg-primary/6 px-2 py-0.5 text-xs text-primary">
            回复
          </span>
          <p class="line-clamp-3 mt-2 text-sm color-muted" v-html="sanitizeHtml(item.content)" />
        </article>
      </div>
      <UEmpty
        v-else-if="!loading"
        icon="i-mdi:comment-outline" :title="keyword ? '没有找到匹配的评论' : '还没有发表过评论'"
        :description="keyword ? '换个关键字，或清除搜索看看全部评论。' : '在文章下面留言后，会出现在这里。'" compact
      />
      <div v-if="pageCount > 1" class="mt-6 flex justify-center">
        <UPagination v-model:page="current" :page-count="pageCount" />
      </div>
    </template>
  </BannerPage>
</template>
