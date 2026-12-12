<script setup>
import dayjs from 'dayjs'

import { computed, ref } from 'vue'

import BannerPage from '@/components/BannerPage.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import { clearReadHistory, readHistoryItems } from '@/composables/useReadHistory'
import { readLaterItems, removeReadLater } from '@/composables/useReadLater'
import { imageUrl } from '@/utils'

/*
稍后读 / 最近阅读: 数据全部来自 localStorage, 不发任何请求。
换浏览器 / 清站点数据后就没了, 页面上直接说明, 别让访客以为是云同步。
*/
const tab = ref('later')
const later = readLaterItems()
const history = readHistoryItems()

const tabs = computed(() => [
  { key: 'later', name: '稍后读', count: later.value.length },
  { key: 'history', name: '最近阅读', count: history.value.length },
])
const currentItems = computed(() => (tab.value === 'later' ? later.value : history.value))

// 按加入 / 阅读的日期分组: 今天、昨天, 更早的写完整日期
function dayLabel(at) {
  const day = dayjs(at).startOf('day')
  const diff = dayjs().startOf('day').diff(day, 'day')
  if (diff === 0) {
    return '今天'
  }
  if (diff === 1) {
    return '昨天'
  }
  return day.format('YYYY年M月D日')
}

const groups = computed(() => {
  const map = new Map()
  for (const item of currentItems.value) {
    const key = dayjs(item.at).format('YYYY-MM-DD')
    if (!map.has(key)) {
      map.set(key, { key, label: dayLabel(item.at), items: [] })
    }
    map.get(key).items.push(item)
  }
  return [...map.values()]
})

const emptyText = computed(() => (tab.value === 'later'
  ? { title: '还没有稍后读的文章', description: '在文章底部点「稍后读」，就会收在这里。' }
  : { title: '还没有阅读记录', description: '打开过的文章会自动出现在这里。' }))

function remove(id) {
  removeReadLater(id)
}

function clearHistory() {
  clearReadHistory()
  window.$message?.success('已清空阅读历史')
}
</script>

<template>
  <BannerPage title="稍后读" label="later" card>
    <div
      role="tablist" aria-label="本地阅读列表"
      class="mx-auto mb-5 max-w-xs flex gap-1 rounded-full bg-surface-soft p-1"
    >
      <button
        v-for="item of tabs" :key="item.key"
        type="button" role="tab"
        :aria-selected="tab === item.key"
        :data-tab="item.key"
        class="flex flex-1 items-center justify-center gap-1 rounded-full py-1.5 text-sm transition-colors"
        :class="tab === item.key ? 'bg-surface text-primary font-medium shadow-sm' : 'color-muted hover:text-main'"
        @click="tab = item.key"
      >
        {{ item.name }}
        <span class="text-xs tabular-nums opacity-70">{{ item.count }}</span>
      </button>
    </div>

    <template v-if="currentItems.length">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm color-muted">
        <span>{{ currentItems.length }} 篇，只保存在当前浏览器</span>
        <button
          v-if="tab === 'history'"
          type="button" class="text-primary hover:underline"
          @click="clearHistory"
        >
          清空历史
        </button>
      </div>
      <div v-for="group of groups" :key="group.key" class="space-y-2">
        <p class="text-xs color-muted">
          {{ group.label }}
        </p>
        <ul class="space-y-3">
          <li
            v-for="item of group.items" :key="`${tab}-${item.id}`"
            class="theme-card theme-card-hover flex items-center gap-3 p-3"
          >
            <RouterLink :to="`/article/${item.id}`" class="min-w-0 flex flex-1 items-center gap-4">
              <img
                v-if="item.cover"
                :src="imageUrl(item.cover, 320)" alt=""
                class="h-16 w-24 shrink-0 rounded-lg bg-surface-soft object-cover" loading="lazy"
              >
              <span class="min-w-0 flex-1">
                <span class="line-clamp-2 font-medium">{{ item.title }}</span>
                <span class="mt-1 block text-xs color-muted">
                  {{ dayjs(item.at).format('YYYY-MM-DD HH:mm') }} {{ tab === 'later' ? '加入' : '读过' }}
                </span>
              </span>
            </RouterLink>
            <button
              v-if="tab === 'later'"
              type="button"
              class="h-9 w-9 flex shrink-0 items-center justify-center rounded-full color-muted transition-colors hover:bg-surface-soft hover:text-main"
              :aria-label="`移出稍后读：${item.title}`"
              @click="remove(item.id)"
            >
              <span class="i-mdi:close" aria-hidden="true" />
            </button>
          </li>
        </ul>
      </div>
    </template>
    <UEmpty
      v-else
      :icon="tab === 'later' ? 'i-mdi:bookmark-outline' : 'i-mdi:history'"
      :title="emptyText.title" :description="emptyText.description"
    />
  </BannerPage>
</template>
