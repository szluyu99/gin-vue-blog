<script setup>
import { onMounted, ref } from 'vue'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import Comment from '@/components/comment/Comment.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import AddLink from './components/AddLink.vue'
import LinkList from './components/LinkList.vue'

const loading = ref(true)
const loadError = ref(false)
const linkList = ref([])

async function getLinks() {
  loading.value = true
  // loadError 只在成功时清, 重试过程中不闪「共 0 位朋友」「暂无友情链接」
  // 补 catch: 以前失败会留下未捕获的 rejection
  // data 为空也不能给 LinkList 传 null, 它里面直接取 linkList.length
  try {
    const res = await api.getLinks()
    loadError.value = false
    linkList.value = res.data ?? []
  }
  catch (err) {
    console.error(err)
    loadError.value = true
  }
  finally {
    loading.value = false
  }
}

onMounted(getLinks)
</script>

<template>
  <BannerPage label="link" title="友情链接" card :loading="loading && !linkList.length && !loadError">
    <div class="space-y-5">
      <!-- 友链列表 -->
      <LinkList v-if="!loadError" :link-list="linkList" />
      <LoadFailed v-else :loading="loading" title="友链没加载出来" @retry="getLinks" />
      <!-- 添加友链 -->
      <AddLink />
      <!-- 评论 -->
      <Comment class="mt-30" :type="2" />
    </div>
  </BannerPage>
</template>
