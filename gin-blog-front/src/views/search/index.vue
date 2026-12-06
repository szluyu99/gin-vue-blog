<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import UPagination from '@/components/ui/UPagination.vue'
import { setPageMeta } from '@/utils/meta'
import { sanitizeHtml } from '@/utils/sanitize'

const route = useRoute()
const router = useRouter()

const PAGE_SIZE = 10
const keyword = ref('')
const input = ref('')
const list = ref([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))

async function search() {
  if (!keyword.value) {
    list.value = []
    total.value = 0
    return
  }
  loading.value = true
  try {
    const resp = await api.searchArticlesPage({
      keyword: keyword.value,
      page_num: page.value,
      page_size: PAGE_SIZE,
    })
    list.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
  }
  catch (err) {
    console.error(err)
  }
  finally {
    loading.value = false
  }
}

function handleSubmit() {
  const kw = input.value.trim()
  if (!kw) {
    return
  }
  router.push({ path: '/search', query: { keyword: kw } })
}

function handlePageChange(value) {
  page.value = value
  search()
  window.scrollTo({ behavior: 'smooth', top: 0 })
}

// 地址栏的 keyword 是唯一来源: 从搜索弹窗「查看全部」跳进来、浏览器前进后退
// 都靠这个 watcher 同步
watch(() => route.query.keyword, (value) => {
  keyword.value = String(value ?? '').trim()
  input.value = keyword.value
  page.value = 1
  setPageMeta({
    title: keyword.value ? `搜索：${keyword.value}` : '搜索',
    description: keyword.value ? `搜索「${keyword.value}」找到的相关文章` : '搜索站内文章',
    // 搜索结果页没有收录价值, 别让搜索引擎把 ?keyword= 的无限组合都抓一遍
    robots: 'noindex,follow',
  })
  search()
}, { immediate: true })
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 py-8">
    <form class="mb-6 flex gap-2" role="search" @submit.prevent="handleSubmit">
      <input
        v-model="input"
        class="block w-full border-0 rounded-full bg-surface px-4 py-2 text-main outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-green-300"
        placeholder="输入文章标题或内容..."
        aria-label="搜索文章标题或内容"
      >
      <button
        type="submit"
        class="shrink-0 rounded-full bg-primary px-5 py-2 text-white transition-colors hover:opacity-90"
      >
        搜索
      </button>
    </form>

    <div v-if="keyword" class="mb-4 text-sm color-muted">
      共找到 {{ total }} 篇与「{{ keyword }}」相关的文章
    </div>

    <div v-if="loading" class="py-12 text-center color-muted">
      搜索中…
    </div>
    <ul v-else-if="list.length" class="space-y-4">
      <li
        v-for="item in list"
        :key="item.id"
        class="border border-line rounded bg-surface p-4 transition-shadow hover:shadow-md"
      >
        <RouterLink
          :to="`/article/${item.id}`"
          class="text-lg text-main font-bold hover:text-primary"
        >
          <span v-html="item.title" />
        </RouterLink>
        <!-- 后端已经在正文里插了 <mark>, 这里只做消毒, 不再二次高亮 -->
        <p class="mt-2 text-sm color-muted" v-html="sanitizeHtml(item.content)" />
      </li>
    </ul>
    <div v-else-if="keyword" class="py-12 text-center color-muted">
      没有找到相关文章
    </div>
    <div v-else class="py-12 text-center color-muted">
      输入关键字开始搜索
    </div>

    <div v-if="pageCount > 1" class="mt-8 flex justify-center">
      <UPagination :page="page" :page-count="pageCount" @update:page="handlePageChange" />
    </div>
  </div>
</template>
