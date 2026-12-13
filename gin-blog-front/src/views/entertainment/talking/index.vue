<script setup>
import dayjs from 'dayjs'
import { computed, onMounted, ref, watch } from 'vue'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { capabilities } from '@/data'
import { avatarUrl } from '@/utils'
import { latestOnly } from '@/utils/latest'
import { scrollBehavior } from '@/utils/motion'
import { relativeTime } from '@/utils/relative-time'

const PAGE_SIZE = 10

const loading = ref(true)
const loadError = ref(false)
const list = ref([])
const total = ref(0)
// 页码写进地址栏: 刷新、分享、从详情页后退都能回到原来那一页
const current = usePageQuery()
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))

watch(current, () => {
  getTalks()
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
})

// 快速翻页时只认最后一次请求, 见 utils/latest.js
const latest = latestOnly()

async function getTalks() {
  const isLatest = latest()
  loading.value = true
  // loadError 只在成功时清, 重试过程中继续显示失败提示 + 按钮加载态,
  // 不让上一页内容顶着新页码出现
  try {
    const resp = await api.getTalks({ page_num: current.value, page_size: PAGE_SIZE })
    if (!isLatest()) {
      return
    }
    loadError.value = false
    list.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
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

onMounted(getTalks)
</script>

<template>
  <BannerPage label="talk" title="说说" card :loading="loading && !list.length && !loadError">
    <LoadFailed v-if="loadError" :loading="loading" @retry="getTalks" />
    <template v-else>
      <p class="pb-4 text-lg">
        共 {{ total }} 条说说
      </p>

      <div v-if="list.length" class="space-y-4">
        <RouterLink
          v-for="(talk, idx) of list" :key="talk.id"
          :to="`/talk/${talk.id}`"
          class="card-enter theme-card theme-card-hover block p-4"
          :style="{ '--i': idx }"
        >
          <div class="flex items-center gap-2">
            <img
              :src="avatarUrl(talk.avatar)" :alt="talk.nickname"
              class="h-9 w-9 shrink-0 rounded-full bg-surface object-cover" loading="lazy"
            >
            <div class="min-w-0 flex-1">
              <p class="flex items-center gap-2 text-sm">
                <span class="font-bold"> {{ talk.nickname || '博主' }} </span>
                <span v-if="talk.is_top" class="rounded bg-accent px-1.5 py-0.5 text-xs text-on-accent">置顶</span>
              </p>
              <p class="text-xs color-muted" :title="dayjs(talk.created_at).format('YYYY-MM-DD HH:mm')">
                {{ relativeTime(talk.created_at) || dayjs(talk.created_at).format('YYYY-MM-DD HH:mm') }}
              </p>
            </div>
          </div>

          <!-- 说说是纯文本, 列表页最多显示 4 行 -->
          <p class="line-clamp-4 mt-3 whitespace-pre-wrap text-sm">
            {{ talk.content }}
          </p>

          <p v-if="capabilities.comment" class="mt-3 flex items-center gap-1 text-xs color-muted" data-talk-comments>
            <span class="i-mdi:comment-outline" />
            {{ talk.comment_count || 0 }} 条评论
          </p>
        </RouterLink>
      </div>
      <UEmpty
        v-else-if="!loading"
        icon="i-mdi:message-text-outline" title="还没有说说" compact
      />

      <div v-if="!loadError && pageCount > 1" class="mt-8 flex justify-center">
        <UPagination v-model:page="current" :page-count="pageCount" />
      </div>
    </template>
  </BannerPage>
</template>
