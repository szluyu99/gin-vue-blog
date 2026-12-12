<script setup>
import dayjs from 'dayjs'

import { computed, ref } from 'vue'

import BannerPage from '@/components/BannerPage.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import { clearReadHistory, readHistoryItems, removeReadHistory } from '@/composables/useReadHistory'
import { clearReadLater, readLaterItems, removeReadLater } from '@/composables/useReadLater'
import { imageUrl } from '@/utils'
import { copyText } from '@/utils/clipboard'
import { loadPosition } from '@/utils/readingProgress'

/*
稍后读 / 最近阅读: 数据全部来自 localStorage, 不发任何请求。
换浏览器 / 清站点数据后就没了, 页面上直接说明, 别让访客以为是云同步。
*/
const tab = ref('later')
const keyword = ref('')
const later = readLaterItems()
const history = readHistoryItems()

const tabs = computed(() => [
  { key: 'later', name: '稍后读', count: later.value.length },
  { key: 'history', name: '最近阅读', count: history.value.length },
])
const currentItems = computed(() => (tab.value === 'later' ? later.value : history.value))
// 两个列表都最多几十篇, 按标题本地过滤就够了, 不需要请求
const searchWord = computed(() => keyword.value.trim().toLowerCase())
const filteredItems = computed(() => {
  if (!searchWord.value) {
    return currentItems.value
  }
  return currentItems.value.filter(item => item.title.toLowerCase().includes(searchWord.value))
})

// 换标签时清掉搜索词, 否则「稍后读」里搜出来的词会带进「最近阅读」
function switchTab(key) {
  tab.value = key
  keyword.value = ''
}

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
  for (const item of filteredItems.value) {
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

// 半途读过的文章显示读到百分之几, 回头接着看心里有数
function readProgress(id) {
  return loadPosition(id)
}

function remove(id) {
  if (tab.value === 'later') {
    removeReadLater(id)
    return
  }
  removeReadHistory(id)
}

function clearHistory() {
  clearReadHistory()
  window.$message?.success('已清空阅读历史')
}

function clearLaterAll() {
  clearReadLater()
  window.$message?.success('已清空稍后读')
}

// 把当前列表（含搜索过滤）导成 Markdown 链接, 方便贴到笔记或发给别人
async function copyMarkdown() {
  const lines = filteredItems.value.map(item => `- [${item.title}](${new URL(`/article/${item.id}`, window.location.origin).href})`)
  try {
    await copyText(lines.join('\n'))
    window.$message?.success(`已复制 ${lines.length} 篇的 Markdown 清单`)
  }
  catch (err) {
    console.error(err)
    window.$message?.info('复制失败，请稍后重试')
  }
}

function clearKeyword() {
  keyword.value = ''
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
        @click="switchTab(item.key)"
      >
        {{ item.name }}
        <span class="text-xs tabular-nums opacity-70">{{ item.count }}</span>
      </button>
    </div>

    <template v-if="currentItems.length">
      <label class="mx-auto mb-3 max-w-md flex items-center gap-2 rounded-full bg-surface-soft px-4 py-2">
        <span class="i-mdi:magnify text-lg color-muted" aria-hidden="true" />
        <input
          v-model="keyword"
          type="search"
          class="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:color-muted"
          :placeholder="tab === 'later' ? '在稍后读里搜索标题' : '在阅读记录里搜索标题'"
          aria-label="按标题搜索"
        >
        <button
          v-if="keyword"
          type="button" class="h-6 w-6 flex items-center justify-center rounded-full color-muted hover:text-main"
          aria-label="清除搜索"
          @click="clearKeyword"
        >
          <span class="i-mdi:close" aria-hidden="true" />
        </button>
      </label>
      <div class="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm color-muted">
        <span v-if="searchWord">{{ filteredItems.length }} 篇匹配，共 {{ currentItems.length }} 篇，只保存在当前浏览器</span>
        <span v-else>{{ currentItems.length }} 篇，只保存在当前浏览器</span>
        <div class="flex items-center gap-3">
          <button
            v-if="filteredItems.length"
            type="button" class="text-primary hover:underline"
            @click="copyMarkdown"
          >
            复制清单
          </button>
          <button
            v-if="tab === 'history'"
            type="button" class="text-primary hover:underline"
            @click="clearHistory"
          >
            清空历史
          </button>
          <button
            v-else
            type="button" class="text-primary hover:underline"
            @click="clearLaterAll"
          >
            全部移出
          </button>
        </div>
      </div>
      <div
        v-if="!filteredItems.length"
        class="py-10 text-center text-sm color-muted"
      >
        没有标题包含「{{ keyword.trim() }}」的文章
        <button type="button" class="ml-2 text-primary hover:underline" @click="clearKeyword">
          清除搜索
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
                  <template v-if="readProgress(item.id)">
                    · 读到 {{ readProgress(item.id) }}%
                  </template>
                </span>
              </span>
            </RouterLink>
            <button
              type="button"
              class="h-9 w-9 flex shrink-0 items-center justify-center rounded-full color-muted transition-colors hover:bg-surface-soft hover:text-main"
              :aria-label="tab === 'later' ? `移出稍后读：${item.title}` : `删除阅读记录：${item.title}`"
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
