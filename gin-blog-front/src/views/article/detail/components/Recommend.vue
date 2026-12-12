<script setup>
import dayjs from 'dayjs'

import { hasReadHistory } from '@/composables/useReadHistory'
import { imageUrl } from '@/utils'

defineProps({
  recommendList: Array,
})
</script>

<template>
  <div v-if="recommendList.length" class="space-y-3">
    <p class="flex items-center text-xl font-bold">
      <span class="i-mdi:thumb-up mr-3 text-orange" /> 相关推荐
    </p>
    <div class="grid grid-cols-12 gap-1.5">
      <div v-for="item of recommendList" :key="item.id" class="group col-span-12 lg:col-span-4">
        <RouterLink :to="`/article/${item.id}`">
          <div class="relative h-[150px] f-c-c overflow-hidden rounded bg-neutral-800 lg:h-[200px]">
            <span
              v-if="hasReadHistory(item.id)"
              class="absolute right-2 top-2 rounded-full bg-primary/90 px-2 py-0.5 text-xs text-on-primary"
            >
              已读
            </span>
            <img v-fade-image :src="imageUrl(item.img, 480)" :alt="item.title" loading="lazy" class="h-full w-full object-cover opacity-40 transition-600 group-hover:scale-110 group-hover:opacity-80">
            <div class="absolute text-center text-white">
              <p class="f-c-c">
                <span class="i-mdi:calendar mr-1" /> {{ dayjs(item.created_at).format('YYYY-MM-DD') }}
              </p>
              <p> {{ item.title }} </p>
            </div>
          </div>
        </RouterLink>
      </div>
    </div>
  </div>
</template>
