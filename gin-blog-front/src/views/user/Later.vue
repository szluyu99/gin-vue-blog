<script setup>
import dayjs from 'dayjs'

import { computed, ref } from 'vue'

import BannerPage from '@/components/BannerPage.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import { clearReadHistory, isHistoryRecordingEnabled, mergeReadHistory, pruneReadHistory, readHistoryItems, removeReadHistory, setHistoryRecordingEnabled } from '@/composables/useReadHistory'
import { clearReadLater, mergeReadLater, readLaterItems, removeReadLater } from '@/composables/useReadLater'
import { imageUrl } from '@/utils'
import { copyText } from '@/utils/clipboard'
import { loadPosition, savePosition } from '@/utils/readingProgress'

/*
稍后读 / 最近阅读: 数据全部来自 localStorage, 不发任何请求。
换浏览器 / 清站点数据后就没了, 页面上直接说明, 别让访客以为是云同步。
*/
const tab = ref('later')
const keyword = ref('')
const later = readLaterItems()
const history = readHistoryItems()
// 不想被记录时可以暂停, 已有记录保留
const historyEnabled = ref(isHistoryRecordingEnabled())

function toggleHistoryRecording() {
  historyEnabled.value = setHistoryRecordingEnabled(!historyEnabled.value)
  window.$message?.success(historyEnabled.value ? '已恢复记录阅读历史' : '已暂停记录阅读历史')
}

// 超过 30 天的记录: 给一个定期打扫的入口, 但不要悄悄删
const PRUNE_DAYS = 30
const oldHistoryCount = computed(() => {
  const cutoff = Date.now() - PRUNE_DAYS * 24 * 60 * 60 * 1000
  return history.value.filter(item => item.at && item.at < cutoff).length
})

function pruneHistory() {
  const removed = pruneReadHistory(PRUNE_DAYS)
  window.$message?.success(removed ? `已清理 ${removed} 篇 ${PRUNE_DAYS} 天前的记录` : '没有需要清理的记录')
}

const tabs = computed(() => [
  { key: 'later', name: '稍后读', count: later.value.length },
  { key: 'history', name: '最近阅读', count: history.value.length },
])

// 一句话概括本地阅读情况: 读过多少、其中多少读到一半(及平均进度)、稍后读攒了多少
const stats = computed(() => {
  const positions = history.value
    .map(item => loadPosition(item.id))
    .filter(percent => !!percent)
  const avg = positions.length
    ? Math.round(positions.reduce((sum, percent) => sum + percent, 0) / positions.length)
    : 0
  return { history: history.value.length, half: positions.length, avg, later: later.value.length }
})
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

const emptyText = computed(() => {
  if (tab.value === 'later') {
    return { title: '还没有稍后读的文章', description: '在文章底部点「稍后读」，就会收在这里。' }
  }
  if (!historyEnabled.value) {
    return { title: '阅读历史已暂停', description: '点上面的「继续记录」，新打开的文章会重新出现在这里。' }
  }
  return { title: '还没有阅读记录', description: '打开过的文章会自动出现在这里。' }
})

// 半途读过的文章显示读到百分之几, 回头接着看心里有数
function readProgress(id) {
  return loadPosition(id)
}

const fileInput = ref(null)

// 阅读进度也一起备份: key 形如 blog-read-<文章 id>, 排除稍后读 / 历史这类固定 key
function collectPositions() {
  const positions = {}
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      const match = /^blog-read-(\d+)$/.exec(key ?? '')
      if (!match) {
        continue
      }
      const percent = Number(localStorage.getItem(key))
      if (Number.isFinite(percent)) {
        positions[match[1]] = percent
      }
    }
  }
  catch {}
  return positions
}

// 本地数据换浏览器 / 清站点数据就会丢, 给一个 JSON 备份的出入口
function exportBackup() {
  const payload = {
    app: 'gin-vue-blog',
    version: 1,
    exported_at: new Date().toISOString(),
    later: later.value,
    history: history.value,
    positions: collectPositions(),
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `reading-list-${dayjs().format('YYYY-MM-DD')}.json`
  link.click()
  URL.revokeObjectURL(url)
  window.$message?.success('备份文件已导出')
}

// 备份是合并而不是覆盖: 新浏览器上导入旧备份不会把这边已经收的冲掉
async function importBackup(event) {
  const file = event?.target?.files?.[0]
  if (!file) {
    return
  }
  try {
    const data = JSON.parse(await file.text())
    if (!data || (!Array.isArray(data.later) && !Array.isArray(data.history))) {
      throw new Error('备份格式不对')
    }
    const laterCount = mergeReadLater(data.later ?? [])
    const historyCount = mergeReadHistory(data.history ?? [])
    // 阅读进度: 只恢复仍在可续读范围内的记录
    let positionCount = 0
    if (data.positions && typeof data.positions === 'object') {
      for (const [id, percent] of Object.entries(data.positions)) {
        const articleId = Number(id)
        if (Number.isFinite(articleId) && articleId > 0 && Number.isFinite(Number(percent))) {
          savePosition(articleId, Number(percent))
          if (loadPosition(articleId) !== null) {
            positionCount++
          }
        }
      }
    }
    const suffix = positionCount ? `，阅读进度 ${positionCount} 篇` : ''
    window.$message?.success(`已合并备份：稍后读 ${laterCount} 篇，阅读历史 ${historyCount} 篇${suffix}`)
  }
  catch (err) {
    console.error(err)
    window.$message?.error?.('文件格式不对，导入失败')
  }
  finally {
    if (event?.target) {
      event.target.value = ''
    }
  }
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
    <p
      v-if="stats.history || stats.later"
      class="mx-auto mb-4 max-w-md text-center text-xs color-muted"
      data-reading-stats
    >
      <span>最近读过 {{ stats.history }} 篇</span>
      <span v-if="stats.half"> · 读到一半 {{ stats.half }} 篇，平均 {{ stats.avg }}%</span>
      <span v-if="stats.later"> · 稍后读 {{ stats.later }} 篇</span>
    </p>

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

    <!-- 阅读历史是自动记录的, 给一个暂停开关; 空列表时也要能看到 -->
    <div
      v-if="tab === 'history'"
      class="mb-3 flex items-center justify-center gap-2 text-xs" data-history-toggle
    >
      <span class="color-muted">
        {{ historyEnabled ? '打开文章会自动记在这里' : '阅读历史已暂停记录' }}
      </span>
      <button
        type="button" class="text-primary hover:underline"
        :aria-pressed="!historyEnabled"
        @click="toggleHistoryRecording"
      >
        {{ historyEnabled ? '暂停记录' : '继续记录' }}
      </button>
    </div>

    <div class="mb-4 flex items-center justify-center gap-4 text-sm" data-reading-backup>
      <button type="button" class="text-primary hover:underline" @click="fileInput?.click()">
        导入备份
      </button>
      <button type="button" class="text-primary hover:underline" @click="exportBackup">
        导出备份
      </button>
      <input
        ref="fileInput" type="file" accept="application/json,.json" class="hidden"
        aria-label="选择阅读数据备份文件" @change="importBackup"
      >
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
            v-if="tab === 'history' && oldHistoryCount"
            type="button" class="text-primary hover:underline"
            :title="`删除 ${PRUNE_DAYS} 天前的阅读记录`"
            @click="pruneHistory"
          >
            清理 {{ PRUNE_DAYS }} 天前（{{ oldHistoryCount }}）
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
