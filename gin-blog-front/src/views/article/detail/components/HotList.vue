<script setup>
import { onMounted } from 'vue'

import { useHotArticles } from '@/composables/useHotArticles'
import { hasReadHistory } from '@/composables/useReadHistory'
import { capabilities } from '@/data/capabilities'

/*
热门文章: 拿不到(新部署没有阅读数据 / 接口失败)就整块不渲染, 侧栏少一个卡片不影响阅读。
榜单在一次会话里只拉一次, 连续读几篇文章不会每篇都请求, 见 composable。
*/
const { list, load } = useHotArticles()
onMounted(load)
</script>

<template>
  <div v-if="list.length" class="card-view space-y-3">
    <div class="flex items-center">
      <span class="i-mdi:fire" aria-hidden="true" />
      <span class="ml-2"> 热门文章 </span>
    </div>
    <ol class="space-y-1">
      <li
        v-for="(item, index) of list" :key="item.id"
        class="border-b-1 border-color-divider border-dashed last:border-none hover:bg-surface-soft"
      >
        <RouterLink :to="`/article/${item.id}`" class="flex items-center gap-2 p-1">
          <!-- 前三名用强调色, 其余灰色, 一眼能看出是榜单 -->
          <span
            class="w-5 shrink-0 text-center text-sm font-bold"
            :class="index < 3 ? 'text-accent' : 'text-muted'"
          >{{ index + 1 }}</span>
          <!-- 标题最多两行: 侧栏窄, 单行截断后中文标题基本只剩开头几个字 -->
          <span class="line-clamp-2 min-w-0 flex-1 leading-snug" :title="item.title">{{ item.title }}</span>
          <span
            v-if="hasReadHistory(item.id)"
            class="i-mdi:check-circle-outline shrink-0 text-sm text-primary"
            role="img" aria-label="已读"
          />
          <!-- 静态站的阅读数停在导出那一刻, 只保留排名 -->
          <span v-if="capabilities.liveStats" class="flex shrink-0 items-center gap-0.5 text-xs text-muted" :aria-label="`${item.view_count} 次阅读`">
            <span class="i-mdi:eye-outline" aria-hidden="true" />
            {{ item.view_count }}
          </span>
        </RouterLink>
      </li>
    </ol>
  </div>
</template>
