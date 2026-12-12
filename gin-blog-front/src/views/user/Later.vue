<script setup>
import dayjs from 'dayjs'

import BannerPage from '@/components/BannerPage.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import { readLaterItems, removeReadLater } from '@/composables/useReadLater'
import { imageUrl } from '@/utils'

/*
稍后读列表: 数据全部来自 localStorage, 不发任何请求。
换浏览器 / 清站点数据后就没了, 页面上直接说明, 别让访客以为是云同步。
*/
const items = readLaterItems()

function remove(id) {
  removeReadLater(id)
}
</script>

<template>
  <BannerPage title="稍后读" label="later" card>
    <template v-if="items.length">
      <p class="mb-5 text-center text-sm text-muted">
        共 {{ items.length }} 篇，只保存在当前浏览器
      </p>
      <ul class="space-y-3">
        <li
          v-for="item of items" :key="item.id"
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
                {{ dayjs(item.at).format('YYYY-MM-DD HH:mm') }} 加入
              </span>
            </span>
          </RouterLink>
          <button
            type="button"
            class="h-9 w-9 flex shrink-0 items-center justify-center rounded-full color-muted transition-colors hover:bg-surface-soft hover:text-main"
            :aria-label="`移出稍后读：${item.title}`"
            @click="remove(item.id)"
          >
            <span class="i-mdi:close" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </template>
    <UEmpty
      v-else
      icon="i-mdi:bookmark-outline" title="还没有稍后读的文章"
      description="在文章底部点「稍后读」，就会收在这里。"
    />
  </BannerPage>
</template>
