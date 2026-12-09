<script setup>
import dayjs from 'dayjs'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import Comment from '@/components/comment/Comment.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import { avatarUrl } from '@/utils'
import { latestOnly } from '@/utils/latest'
import { setPageMeta } from '@/utils/meta'

const route = useRoute()
const router = useRouter()

const loading = ref(true)
const loadError = ref(false)
const talk = ref(null)

// 卸载或重试时只认最后一次请求: 晚到的成功响应会改全站 meta,
// 晚到的 6002 还会把已经离开的用户跳到 /404
const latest = latestOnly()

// 说说详情原来不更新分享元信息: 转发出去的卡片只有通用的「说说」,
// 读的人看不到内容. 取正文开头做标题和摘要, 和文章详情保持一致
function applyTalkMeta(t) {
  const preview = String(t?.content ?? '').replace(/\s+/g, ' ').trim()
  if (!preview) {
    return
  }
  const title = preview.length > 20 ? `${preview.slice(0, 20)}…` : preview
  setPageMeta({
    title: `${title} - ${import.meta.env.VITE_APP_TITLE}`,
    description: preview.slice(0, 80),
    type: 'article',
    publishedTime: t.created_at,
    modifiedTime: t.updated_at || t.created_at,
  })
}

async function loadTalk() {
  const isLatest = latest()
  loading.value = true
  // loadError 只在成功时清: 重试期间保持失败提示和按钮加载态, 不先闪回旧内容
  try {
    const resp = await api.getTalk(route.params.id)
    if (!isLatest()) {
      return
    }
    if (!resp.data) {
      loadError.value = true
      return
    }
    loadError.value = false
    talk.value = resp.data
    applyTalkMeta(talk.value)
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    // 私密说说在后端就当作不存在 (6002), 跳 404; 网络错误、限流等就留在原页
    console.error(err)
    if (err?.code === 6002) {
      router.replace('/404')
    }
    else {
      loadError.value = true
    }
  }
  finally {
    if (isLatest()) {
      loading.value = false
    }
  }
}

onMounted(loadTalk)
onBeforeUnmount(() => latest())
</script>

<template>
  <BannerPage label="talk" title="说说" card :loading="loading && !talk && !loadError">
    <LoadFailed v-if="loadError" :loading="loading" title="说说的内容没加载出来" @retry="loadTalk" />
    <template v-else-if="talk">
      <div class="flex items-center gap-2">
        <img
          :src="avatarUrl(talk.avatar)" :alt="talk.nickname"
          class="h-11 w-11 shrink-0 rounded-full bg-surface-soft object-cover"
        >
        <div class="min-w-0 flex-1">
          <p class="flex items-center gap-2">
            <span class="font-bold"> {{ talk.nickname || '博主' }} </span>
            <span v-if="talk.is_top" class="rounded bg-accent px-1.5 py-0.5 text-xs text-on-accent">置顶</span>
          </p>
          <p class="text-xs color-muted">
            {{ dayjs(talk.created_at).format('YYYY-MM-DD HH:mm') }}
          </p>
        </div>
      </div>

      <!-- 说说是纯文本, 保留用户敲的换行 -->
      <p class="my-5 whitespace-pre-wrap leading-relaxed">
        {{ talk.content }}
      </p>

      <RouterLink to="/talks" class="text-sm text-primary">
        ← 返回说说列表
      </RouterLink>

      <!-- 评论: type 3 就是说说, topic_id 由路由参数带过去 -->
      <Comment class="mt-16" :type="3" />
    </template>
  </BannerPage>
</template>
