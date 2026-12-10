<script setup>
import { NAlert, NButton, NEmpty, NImage, NInput, NPopconfirm } from 'naive-ui'
import { onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'

import api from '@/api'
import CommonPage from '@/components/common/CommonPage.vue'
import { convertImgUrl, IMG_PLACEHOLDER } from '@/utils'
import { latestOnly } from '@/utils/latest'

defineOptions({ name: '相册管理' })

// 相册一般几十张, 一次拉完: 分页拖拽/上下移动跨页会很别扭。超过上限时给出提示
const PAGE_SIZE = 100
const list = ref([])
const total = ref(0)
const loading = ref(false)
const loadError = ref(false)
const latest = latestOnly()

// 每条各自的在途标记: 同一条连点只发一次, 不同照片可以并行
const saving = reactive(new Set())
const moving = reactive(new Set())
const removing = reactive(new Set())

// 输入框里的值去掉首尾空白后和已保存的说明不一样才算有改动:
// 只多打了空格时保存按钮不该亮, 点了也不该假装保存了一次
function isDirty(item) {
  return (item.draft ?? '').trim() !== (item.caption ?? '')
}

async function fetchList() {
  const isLatest = latest()
  loading.value = true
  try {
    const resp = await api.getAlbums({ page_num: 1, page_size: PAGE_SIZE })
    if (!isLatest()) {
      return
    }
    loadError.value = false
    // 上移 / 下移 / 移出后都会重新拉取, 不能把正在编辑、还没保存的说明草稿
    // 用服务端的旧值盖掉 —— 在别的照片上点一下排序, 当前输入的内容就没了
    const unsaved = new Map(
      list.value.filter(isDirty).map(e => [e.id, e.draft]),
    )
    // draft 是输入框里的值, 和已保存的 caption 比较决定保存按钮是否可用
    list.value = (resp.data?.page_data ?? []).map(e => ({
      ...e,
      draft: unsaved.has(e.id) ? unsaved.get(e.id) : (e.caption ?? ''),
    }))
    total.value = resp.data?.total ?? 0
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    console.error(err)
    loadError.value = true
    list.value = []
    total.value = 0
  }
  finally {
    if (isLatest()) {
      loading.value = false
    }
  }
}

async function saveCaption(item) {
  if (saving.has(item.id)) {
    return
  }
  const caption = item.draft?.trim() ?? ''
  if (caption === (item.caption ?? '')) {
    // 只多了首尾空白: 归一化输入框, 不把「没改动」当成一次保存
    item.draft = caption
    return
  }
  saving.add(item.id)
  try {
    await api.updateAlbumCaption(item.upload_id, caption)
    item.caption = caption
    item.draft = caption
    window.$message?.success('说明已保存')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    saving.delete(item.id)
  }
}

// 上移 / 下移: 交给后端重排, 成功后重新拉一次, 顺序和前台一致
async function move(item, direction) {
  if (moving.has(item.id)) {
    return
  }
  moving.add(item.id)
  try {
    await api.moveAlbumPhoto(item.id, direction)
    await fetchList()
  }
  catch (err) {
    console.error(err)
  }
  finally {
    moving.delete(item.id)
  }
}

async function remove(item) {
  if (removing.has(item.id)) {
    return
  }
  removing.add(item.id)
  try {
    await api.removeAlbumPhotos([item.upload_id])
    window.$message?.success('已移出相册')
    await fetchList()
  }
  catch (err) {
    console.error(err)
  }
  finally {
    removing.delete(item.id)
  }
}

onMounted(fetchList)
</script>

<template>
  <CommonPage title="相册管理">
    <template #action>
      <RouterLink to="/setting/media">
        <NButton type="primary">
          <template #icon>
            <i class="i-mdi:image-plus" />
          </template>
          去媒体库挑图
        </NButton>
      </RouterLink>
    </template>

    <NAlert v-if="loadError" type="error" class="mb-4" title="相册没加载出来">
      <div class="flex items-center justify-between gap-4">
        <span>请检查网络或服务状态后重试，相册里已有的照片并没有丢。</span>
        <NButton size="small" :loading="loading" :disabled="loading" @click="fetchList">
          {{ loading ? '加载中' : '重新加载' }}
        </NButton>
      </div>
    </NAlert>

    <NEmpty
      v-if="!loading && !loadError && !list.length"
      description="相册还是空的，去媒体库点「加入相册」"
      class="py-10"
    />
    <template v-else>
      <p class="mb-3 text-sm text-gray-500">
        共 {{ total }} 张；这里的顺序就是前台相册的顺序
        <template v-if="total > PAGE_SIZE">
          （超过 {{ PAGE_SIZE }} 张，这里只显示前面一部分）
        </template>
      </p>
      <div class="grid grid-cols-1 gap-4 lg:grid-cols-3 sm:grid-cols-2 xl:grid-cols-4">
        <div
          v-for="(item, index) in list"
          :key="item.id"
          class="border border-gray-200 rounded p-3 dark:border-gray-700"
        >
          <NImage
            :src="convertImgUrl(item.url)"
            :fallback-src="IMG_PLACEHOLDER"
            :img-props="{ style: { width: '100%', height: '140px', objectFit: 'cover', borderRadius: '3px' } }"
          />
          <div class="mt-2 truncate text-xs text-gray-500" :title="item.name">
            {{ item.name }}
          </div>
          <div class="mt-2 flex gap-2">
            <NInput
              v-model:value="item.draft"
              size="small"
              maxlength="255"
              show-count
              clearable
              placeholder="说明（留空显示文件名）"
              @keyup.enter="saveCaption(item)"
            />
            <NButton
              size="small"
              type="primary"
              secondary
              :loading="saving.has(item.id)"
              :disabled="saving.has(item.id) || !isDirty(item)"
              @click="saveCaption(item)"
            >
              保存
            </NButton>
          </div>
          <div class="mt-2 flex flex-wrap gap-2">
            <NButton
              size="small"
              :loading="moving.has(item.id)"
              :disabled="moving.has(item.id) || saving.has(item.id) || index === 0"
              @click="move(item, 'up')"
            >
              上移
            </NButton>
            <NButton
              size="small"
              :loading="moving.has(item.id)"
              :disabled="moving.has(item.id) || saving.has(item.id) || index === list.length - 1"
              @click="move(item, 'down')"
            >
              下移
            </NButton>
            <NPopconfirm @positive-click="remove(item)">
              <template #trigger>
                <NButton
                  size="small"
                  type="error"
                  ghost
                  :loading="removing.has(item.id)"
                  :disabled="removing.has(item.id) || saving.has(item.id)"
                >
                  移出相册
                </NButton>
              </template>
              只从相册移除，文件和媒体库记录都保留。确定吗？
            </NPopconfirm>
          </div>
        </div>
      </div>
    </template>
  </CommonPage>
</template>
