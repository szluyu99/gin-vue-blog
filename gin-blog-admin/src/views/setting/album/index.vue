<script setup>
import { NAlert, NButton, NEmpty, NImage, NInput, NPopconfirm, NSelect } from 'naive-ui'
import { computed, onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'

import api from '@/api'
import CommonPage from '@/components/common/CommonPage.vue'
import CrudModal from '@/components/crud/CrudModal.vue'
import { convertImgUrl, IMG_PLACEHOLDER, thumbUrl } from '@/utils'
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
// 改合集 / 管理合集各自的在途标记
const collecting = reactive(new Set())
const savingCollection = reactive(new Set())
const removingCollection = reactive(new Set())

// 相册合集: 新建 / 改名 / 删除; 每张照片可以从下拉里选一个合集
const collections = ref([])
const collectionsVisible = ref(false)
const newCollectionName = ref('')
const creatingCollection = ref(false)
const collectionOptions = computed(() => [
  { label: '未分组', value: 0 },
  ...collections.value.map(c => ({ label: c.name, value: c.id })),
])

async function fetchCollections() {
  try {
    const resp = await api.getAlbumCollections()
    collections.value = (resp.data ?? []).map(c => ({ ...c, draft: c.name }))
  }
  catch (err) {
    // 合集拉不到不影响照片列表, 只是下拉里只剩「未分组」
    console.error(err)
  }
}

async function changeCollection(item, collectionId) {
  if (collecting.has(item.id) || collectionId === item.collection_id) {
    return
  }
  collecting.add(item.id)
  try {
    await api.setAlbumPhotoCollection(item.upload_id, collectionId)
    item.collection_id = collectionId
    item.collection_name = collections.value.find(c => c.id === collectionId)?.name ?? ''
    window.$message?.success(collectionId > 0 ? '已放进合集' : '已移回未分组')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    collecting.delete(item.id)
  }
}

async function createCollection() {
  const name = newCollectionName.value.trim()
  if (!name || creatingCollection.value) {
    return
  }
  creatingCollection.value = true
  try {
    await api.createAlbumCollection(name)
    newCollectionName.value = ''
    window.$message?.success('合集已创建')
    await fetchCollections()
  }
  catch (err) {
    console.error(err)
  }
  finally {
    creatingCollection.value = false
  }
}

async function renameCollection(item) {
  const name = item.draft?.trim() ?? ''
  if (!name || savingCollection.has(item.id) || name === item.name) {
    return
  }
  savingCollection.add(item.id)
  try {
    await api.renameAlbumCollection(item.id, name)
    item.name = name
    item.draft = name
    // 照片卡片上的合集名跟着改
    list.value.forEach((photo) => {
      if (photo.collection_id === item.id) {
        photo.collection_name = name
      }
    })
    window.$message?.success('合集已改名')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    savingCollection.delete(item.id)
  }
}

async function removeCollection(item) {
  if (removingCollection.has(item.id)) {
    return
  }
  removingCollection.add(item.id)
  try {
    await api.deleteAlbumCollection(item.id)
    window.$message?.success('合集已删除，照片回到未分组')
    await Promise.all([fetchCollections(), fetchList()])
  }
  catch (err) {
    console.error(err)
  }
  finally {
    removingCollection.delete(item.id)
  }
}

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

onMounted(() => {
  fetchList()
  fetchCollections()
})
</script>

<template>
  <CommonPage title="相册管理">
    <template #action>
      <NButton secondary @click="collectionsVisible = true">
        <template #icon>
          <i class="i-mdi:folder-multiple-image" />
        </template>
        管理合集
      </NButton>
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
    <!-- 首屏加载: 以前会显示「共 0 张」加一片空白, 看起来像相册被清空了 -->
    <p v-else-if="loading && !list.length && !loadError" class="py-10 text-center text-sm text-gray-500" role="status">
      加载中…
    </p>
    <template v-else>
      <p class="mb-3 text-sm text-gray-500">
        共 {{ loadError ? '—' : total }} 张；这里的顺序就是前台相册的顺序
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
            :src="thumbUrl(item.url)"
            :preview-src="convertImgUrl(item.url)"
            :fallback-src="IMG_PLACEHOLDER"
            lazy
            :img-props="{ style: { width: '100%', height: '140px', objectFit: 'cover', borderRadius: '3px' } }"
          />
          <div class="mt-2 truncate text-xs text-gray-500" :title="item.name">
            {{ item.name }}
          </div>
          <!-- 所属合集: 换合集只影响前台筛选, 不改变照片顺序 -->
          <NSelect
            class="mt-2"
            size="small"
            :value="item.collection_id"
            :options="collectionOptions"
            :loading="collecting.has(item.id)"
            :disabled="collecting.has(item.id)"
            @update:value="changeCollection(item, $event)"
          />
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

    <CrudModal v-model:visible="collectionsVisible" title="管理相册合集" :show-footer="false">
      <div class="mb-4 flex gap-2">
        <NInput
          v-model:value="newCollectionName"
          maxlength="50"
          placeholder="新合集名称，如「旅行」"
          @keyup.enter="createCollection"
        />
        <NButton type="primary" :loading="creatingCollection" :disabled="creatingCollection" @click="createCollection">
          新建
        </NButton>
      </div>
      <NEmpty v-if="!collections.length" description="还没有合集，先新建一个" />
      <div v-else class="space-y-2">
        <div v-for="item in collections" :key="item.id" class="flex items-center gap-2">
          <NInput v-model:value="item.draft" size="small" maxlength="50" />
          <span class="shrink-0 text-xs text-gray-500">{{ item.count }} 张</span>
          <NButton
            size="small"
            :loading="savingCollection.has(item.id)"
            :disabled="savingCollection.has(item.id) || !item.draft?.trim() || item.draft.trim() === item.name"
            @click="renameCollection(item)"
          >
            保存
          </NButton>
          <NPopconfirm @positive-click="removeCollection(item)">
            <template #trigger>
              <NButton size="small" type="error" ghost :loading="removingCollection.has(item.id)" :disabled="removingCollection.has(item.id)">
                删除
              </NButton>
            </template>
            删除后合集里的照片回到未分组，不会被删除。确定吗？
          </NPopconfirm>
        </div>
      </div>
    </CrudModal>
  </CommonPage>
</template>
