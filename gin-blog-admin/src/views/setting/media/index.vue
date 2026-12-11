<script setup>
import { useClipboard } from '@vueuse/core'
import { NAlert, NButton, NCheckbox, NEmpty, NImage, NInput, NPagination, NPopconfirm, NTag } from 'naive-ui'
import { computed, onMounted, reactive, ref } from 'vue'

import api from '@/api'
import CommonPage from '@/components/common/CommonPage.vue'
import { convertImgUrl, formatDate, IMG_PLACEHOLDER, thumbUrl } from '@/utils'
import { isImeComposing } from '@/utils/ime'
import { latestOnly } from '@/utils/latest'

defineOptions({ name: '媒体库' })

const { copy } = useClipboard()

const list = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = 12
const keyword = ref('')
const loading = ref(false)
// 接口失败时不能显示成「共 0 个文件 / 还没有上传记录」, 会让人以为媒体库被清空了
const loadError = ref(false)
// 快速改关键词 / 翻页时, 慢回来的旧请求不能把别的条件下的结果填进来
const latest = latestOnly()

// 媒体库总用量: 条数与占用空间, 跟着删除操作刷新
const usage = ref({ count: 0, total_size: 0 })
async function fetchUsage() {
  try {
    const resp = await api.getUploadUsage()
    usage.value = resp.data ?? { count: 0, total_size: 0 }
  }
  catch (err) {
    // 用量只是辅助信息, 拉不到不影响列表
    console.error(err)
  }
}

const usageText = computed(() => {
  const bytes = usage.value.total_size ?? 0
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  }
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
})

async function fetchList() {
  const isLatest = latest()
  loading.value = true
  // loadError 留到成功再清: 重试时先清掉会让错误条消失、只剩一片空白,
  // 看起来像媒体库真的被清空了
  try {
    const resp = await api.getUploads({
      keyword: keyword.value,
      page_num: page.value,
      page_size: pageSize,
    })
    if (!isLatest()) {
      return
    }
    loadError.value = false
    list.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
    // 当前页被删空了 (并发删除, 或别人也删了): 退一页重新查, 而不是显示成
    // 「还没有上传记录」、分页条也跟着消失。有数据说明只是页码超出,
    // 退到第 1 页还空就停, 不会死循环
    if (!list.value.length && page.value > 1 && total.value > 0) {
      page.value -= 1
      await fetchList()
    }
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

function handleSearch(event) {
  // 中文输入法组词时按回车是在选词, 不能顺手查一次
  if (isImeComposing(event)) {
    return
  }
  page.value = 1
  fetchList()
}

// 清空按钮的 clear 事件早于 v-model 更新 (naive-ui 先 emit clear 再改值),
// 直接调 handleSearch 会拿着旧关键词再查一次; 这里显式清掉再查
function handleClear() {
  keyword.value = ''
  page.value = 1
  fetchList()
}

function handlePageChange(value) {
  page.value = value
  fetchList()
}

// 勾选: 批量加入 / 移出相册用, 跨页也能攒
const selected = reactive(new Set())

// 删除中: 同一条连点「确定」以前会发两次 DELETE, 两个响应都按旧列表长度
// 判断「删的是本页最后一条」, 页码会连退两页
const deleting = reactive(new Set())

async function handleDelete(id) {
  if (deleting.has(id)) {
    return
  }
  deleting.add(id)
  try {
    await api.deleteUploads([id])
    // 删掉的图不能再留在勾选里: 否则顶部一直显示「已选 N 张」却找不到那张,
    // 批量加入相册还会把已删除的 id 一起提交, 提示的数量对不上
    selected.delete(id)
    window.$message?.success('已删除')
    // 是否退页交给 fetchList 按返回结果判断: 并发删掉两条时, 两个请求
    // 看到的都是请求发出前的旧长度, 按旧长度各退一次会落到空页
    await Promise.all([fetchList(), fetchUsage()])
  }
  catch (err) {
    console.error(err)
  }
  finally {
    deleting.delete(id)
  }
}

// 相册: 从媒体库里挑图加入前台相册, 只影响展示, 不动文件。
// 每条各自记在途: 同一条连点只发一次, 不同图片可以并行。
const albuming = reactive(new Set())

async function toggleAlbum(item) {
  if (albuming.has(item.id)) {
    return
  }
  albuming.add(item.id)
  try {
    if (item.in_album) {
      await api.removeAlbumPhotos([item.id])
      item.in_album = false
      window.$message?.success('已移出相册')
    }
    else {
      await api.addAlbumPhotos([item.id])
      item.in_album = true
      window.$message?.success('已加入相册')
    }
  }
  catch (err) {
    console.error(err)
  }
  finally {
    albuming.delete(item.id)
  }
}

// 批量加入 / 移出: 勾选多张一次处理, 不用一张张点
function toggleSelect(id) {
  if (selected.has(id)) {
    selected.delete(id)
  }
  else {
    selected.add(id)
  }
}

const batchAlbumming = ref(false)

async function batchAlbum(add) {
  const ids = [...selected]
  if (!ids.length || batchAlbumming.value) {
    return
  }
  batchAlbumming.value = true
  try {
    if (add) {
      await api.addAlbumPhotos(ids)
    }
    else {
      await api.removeAlbumPhotos(ids)
    }
    window.$message?.success(add ? `已把 ${ids.length} 张图片加入相册` : `已把 ${ids.length} 张图片移出相册`)
    selected.clear()
    await fetchList()
  }
  catch (err) {
    console.error(err)
  }
  finally {
    batchAlbumming.value = false
  }
}

function copyUrl(url) {
  // 库里存的是 public/uploaded/xxx 这种相对路径 (没有前导斜杠): 原样复制,
  // 粘到文章 / 别的页面会被当成相对当前路由的地址, 图片直接裂掉。
  // 复制成完整地址, 直接粘到 Markdown 或浏览器里都能用
  copy(new URL(convertImgUrl(url), window.location.origin).href)
  window.$message?.success('地址已复制')
}

function sizeText(bytes) {
  if (!bytes) {
    return '-'
  }
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

onMounted(() => {
  fetchList()
  fetchUsage()
})
</script>

<template>
  <CommonPage>
    <div class="mb-4 flex flex-wrap items-center gap-3">
      <NInput
        v-model:value="keyword"
        placeholder="按文件名 / 地址搜索"
        clearable
        class="max-w-80"
        @keyup.enter="handleSearch"
        @clear="handleClear"
      />
      <NButton type="primary" @click="handleSearch">
        搜索
      </NButton>
      <span class="text-sm text-gray-500">
        <!-- 首屏还在拉的时候不能显示「共 0 个文件」, 看起来像媒体库是空的 -->
        共 {{ loadError || (loading && !list.length) ? '—' : total }} 个文件<template v-if="!loadError && !keyword"> · 占用 {{ usageText }}</template>
      </span>
      <!-- 勾选多张后批量加/移出相册 -->
      <template v-if="selected.size">
        <span class="text-sm text-primary">已选 {{ selected.size }} 张</span>
        <NButton size="small" secondary :loading="batchAlbumming" :disabled="batchAlbumming" @click="batchAlbum(true)">
          批量加入相册
        </NButton>
        <NButton size="small" secondary :loading="batchAlbumming" :disabled="batchAlbumming" @click="batchAlbum(false)">
          批量移出相册
        </NButton>
        <NButton size="small" quaternary @click="selected.clear()">
          取消选择
        </NButton>
      </template>
    </div>

    <NAlert v-if="loadError" type="error" class="mb-4" title="媒体库没加载出来">
      <div class="flex items-center justify-between gap-4">
        <span>请检查网络或服务状态后重试，列表里的条目并没有丢。</span>
        <NButton size="small" :loading="loading" :disabled="loading" @click="fetchList">
          {{ loading ? '加载中' : '重新加载' }}
        </NButton>
      </div>
    </NAlert>

    <NEmpty
      v-if="!loading && !loadError && !list.length"
      description="还没有上传记录，新上传的图片会出现在这里"
      class="py-10"
    />
    <!-- 首屏加载: 以前这里是一片空白, 配合「共 0 个文件」看起来像库被清空了 -->
    <p v-else-if="loading && !list.length && !loadError" class="py-10 text-center text-sm text-gray-500" role="status">
      加载中…
    </p>

    <div v-else class="grid grid-cols-1 gap-4 lg:grid-cols-3 sm:grid-cols-2 xl:grid-cols-4">
      <div
        v-for="item in list"
        :key="item.id"
        class="border border-gray-200 rounded p-3 dark:border-gray-700"
      >
        <div class="mb-2 flex items-center justify-between">
          <NCheckbox
            :checked="selected.has(item.id)"
            :aria-label="`选择 ${item.name}`"
            @update:checked="toggleSelect(item.id)"
          />
          <NTag v-if="item.in_album" type="success" size="small" class="shrink-0">
            相册
          </NTag>
        </div>
        <NImage
          :src="thumbUrl(item.url)"
          :preview-src="convertImgUrl(item.url)"
          :fallback-src="IMG_PLACEHOLDER"
          lazy
          :img-props="{ style: { width: '100%', height: '140px', objectFit: 'cover', borderRadius: '3px' } }"
        />
        <div class="mt-2 truncate" :title="item.name">
          {{ item.name }}
        </div>
        <div class="text-xs text-gray-500">
          {{ sizeText(item.size) }} · {{ formatDate(item.created_at, 'YYYY-MM-DD HH:mm') }}
        </div>
        <div class="mt-2 flex flex-wrap gap-2">
          <NButton size="small" :loading="albuming.has(item.id)" :disabled="albuming.has(item.id)" @click="toggleAlbum(item)">
            {{ item.in_album ? '移出相册' : '加入相册' }}
          </NButton>
          <NButton size="small" @click="copyUrl(item.url)">
            复制地址
          </NButton>
          <NPopconfirm @positive-click="handleDelete(item.id)">
            <template #trigger>
              <NButton size="small" type="error" ghost :loading="deleting.has(item.id)" :disabled="deleting.has(item.id)">
                删除
              </NButton>
            </template>
            删除后已引用它的文章会显示裂图，确定要删除吗？
          </NPopconfirm>
        </div>
      </div>
    </div>

    <div v-if="total > pageSize" class="mt-4 flex justify-center">
      <NPagination
        :page="page"
        :page-size="pageSize"
        :item-count="total"
        @update:page="handlePageChange"
      />
    </div>
  </CommonPage>
</template>
