<script setup>
import { onMounted, ref } from 'vue'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import { categoryArticlesPath } from '@/utils'

const loading = ref(true)
const loadError = ref(false)
const categoryList = ref([])

async function getCategorys() {
  loading.value = true
  // loadError 只在成功时清: 重试过程中先清掉会先闪出「共 0 个分类」
  // 和「还没有分类」的空状态
  // 失败时 loading 也要复位, 否则页面卡在加载态;
  // data 为空不能让 categoryList 变成 null, 模板里直接取 .length
  try {
    const resp = await api.getCategorys()
    loadError.value = false
    categoryList.value = resp.data ?? []
  }
  catch (err) {
    console.error(err)
    loadError.value = true
  }
  finally {
    loading.value = false
  }
}

onMounted(getCategorys)
</script>

<template>
  <BannerPage :loading="loading" title="分类" label="category" card>
    <LoadFailed v-if="loadError" :loading="loading" @retry="getCategorys" />
    <template v-else>
      <!-- 横幅上已经写着"分类"了, 这里只说明数量 -->
      <p class="text-center text-muted">
        共 {{ categoryList.length }} 个分类
      </p>
      <!-- 原来是单列列表: 970px 宽的卡片里放几行左对齐文字, 大片空白。
         改成响应式网格, 每项自成一张小卡片, 文章数用 badge 挂在右侧 -->
      <ul class="grid grid-cols-1 mt-6 gap-4 lg:grid-cols-3 sm:grid-cols-2">
        <li v-for="c of categoryList" :key="c.id">
          <RouterLink
            :to="categoryArticlesPath(c)"
            class="group theme-card theme-card-hover flex items-center justify-between gap-3 px-4 py-3"
          >
            <span class="flex items-center gap-2 truncate">
              <span class="h-3 w-3 shrink-0 rounded-full bg-primary transition-300 group-hover:bg-accent" />
              <span class="truncate text-lg group-hover:text-primary">{{ c.name }}</span>
            </span>
            <span class="shrink-0 rounded-full bg-primary/6 px-2 py-0.5 text-xs text-primary">
              {{ c.article_count ?? 0 }}
            </span>
          </RouterLink>
        </li>
      </ul>

      <UEmpty
        v-if="!loading && !categoryList.length"
        icon="i-mdi:folder-open-outline" title="还没有分类" compact
      />
    </template>
  </BannerPage>
</template>
