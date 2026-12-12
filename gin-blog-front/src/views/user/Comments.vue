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
// 首屏是否已经带着登录态拉过列表: 强刷时资料加载完成 (userId '' → 真实 id)
// 不是换账号, 不能清空列表、把页码打回第 1 页。请求所属的登录代际也要记下:
// 旧 cookie 失效被重置、重新登录后代际对不上, 那次结果不算数, 需要补拉
let loadedWithSession = false
let loadedEpoch = null
// 首屏那次请求是否真的成功了: 失败后资料才回来时要按当前页重试
let loadedOk = false

async function getComments() {
  const isLatest = latest()
  // 资料还没回来时 userId 是空的, 但接口只认 cookie, 可以先拉
  if (!userStore.loggedIn) {
    loading.value = false
    return
  }
  loading.value = true
  loadedWithSession = true
  loadedEpoch = userStore.authEpoch
  loadedOk = false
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
    loadedOk = true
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

// 删除中: 同一条连点「删除」只发一次请求
const deleting = reactive(new Set())
// 删除前先就地确认一次: 顶级评论会连带删除回复, 不能一点就没
const confirmingId = ref(null)

function cancelRemove() {
  confirmingId.value = null
}

async function removeComment(item) {
  if (deleting.has(item.id)) {
    return
  }
  if (confirmingId.value !== item.id) {
    confirmingId.value = item.id
    return
  }
  confirmingId.value = null
  deleting.add(item.id)
  try {
    await api.deleteMyComment(item.id)
    window.$message?.success('已删除该评论')
    list.value = list.value.filter(e => e.id !== item.id)
    // 删掉当前页最后一条时回到上一页; 否则重新拉当前页, 让后面的条目补上来。
    // 总数和页码都以服务端为准: 顶级评论可能连带删掉了回复
    if (!list.value.length && current.value > 1) {
      current.value -= 1
    }
    else {
      await getComments()
    }
  }
  catch (err) {
    console.error(err)
  }
  finally {
    deleting.delete(item.id)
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
watch(() => userStore.userId, (id, prevId) => {
  if (id) {
    if (!prevId) {
      // 强刷时资料才加载出来 ('' → 真实 id), 不是换账号: 首屏请求在途或
      // 已经带着同一代际的登录态拉成功, 就保持当前页, 不要把 ?page=N 冲掉。
      // 旧 cookie 被作废 / 重新登录后代际对不上, 或首屏请求失败, 按当前页补拉
      if (loadedWithSession && loadedEpoch === userStore.authEpoch && (loading.value || loadedOk)) {
        return
      }
      getComments()
      return
    }
    // 换账号后列表、总数、页码都属于上一个账号: 先清空并从第 1 页重拉
    latest()
    list.value = []
    keyword.value = ''
    searchInput.value = ''
    total.value = 0
    loadError.value = false
    const wasFirst = current.value === 1
    current.value = 1
    // 页码变了就交给 watch(current) 拉第 1 页; 本来就在第 1 页时它不会触发
    if (wasFirst) {
      getComments()
    }
    return
  }
  // 退出登录: 让在途请求失效, 旧账号的评论晚回来也不能再填进列表
  latest()
  loading.value = false
  loadedWithSession = false
  loadedOk = false
  list.value = []
  keyword.value = ''
  searchInput.value = ''
  total.value = 0
  loadError.value = false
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
            <div class="flex shrink-0 items-center gap-3">
              <span
                v-if="hasReadHistory(item.topic_id)"
                class="rounded-full bg-primary/8 px-2 text-xs text-primary"
              >
                已读
              </span>
              <span class="text-xs color-muted tabular-nums">
                {{ dayjs(item.created_at).format('YYYY-MM-DD HH:mm') }}
              </span>
              <template v-if="confirmingId === item.id">
                <button
                  type="button"
                  class="text-xs color-red disabled:cursor-not-allowed disabled:opacity-60"
                  :disabled="deleting.has(item.id)"
                  @click="removeComment(item)"
                >
                  确定删除
                </button>
                <button type="button" class="text-xs color-muted" :disabled="deleting.has(item.id)" @click="cancelRemove">
                  取消
                </button>
              </template>
              <button
                v-else
                type="button"
                class="text-xs color-muted disabled:cursor-not-allowed hover:color-red disabled:opacity-60"
                :disabled="deleting.has(item.id)"
                :aria-label="`删除评论：${item.article_title}`"
                @click="removeComment(item)"
              >
                删除
              </button>
            </div>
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
