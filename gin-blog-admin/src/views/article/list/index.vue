<script setup>
import { NButton, NDatePicker, NForm, NFormItem, NInput, NPopconfirm, NRadio, NRadioGroup, NSelect, NTabPane, NTabs, NUpload } from 'naive-ui'
import { computed, defineOptions, onActivated, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import { articleTypeOptions } from '@/assets/config'
import CommonPage from '@/components/common/CommonPage.vue'

import CrudModal from '@/components/crud/CrudModal.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import QueryItem from '@/components/crud/QueryItem.vue'
import { useCRUD } from '@/composables'
import { apiUrl } from '@/utils'

import { createColumns, withPublishAtColumn } from './columns.js'
import { useArticleBatch } from './useArticleBatch.js'
import { useArticleOptions } from './useArticleOptions.js'
import { useArticleTransfer } from './useArticleTransfer.js'

// 需要 KeepAlive 必须写 name 属性, 并且和 router 中 name 对应
defineOptions({ name: '文章列表' })

const route = useRoute()
const router = useRouter()

const $table = ref(null)

// 仪表盘的「收藏量」带着 ?sort=favorite 进来, 直接按收藏量排序看排行
const initialSort = ['created', 'updated', 'favorite'].includes(route.query.sort) ? route.query.sort : null

const queryItems = ref({
  title: '', // 标题
  type: null, // 类型
  category_id: null, // 分类
  tag_id: null, // 标签
  series: null, // 专栏
  date_from: null, // 创建起始日期, yyyy-MM-dd
  date_to: null, // 创建截止日期, yyyy-MM-dd
  sort: initialSort, // 排序: created / updated / favorite, 空为置顶优先
})

const extraParams = ref({
  is_delete: null, // 未删除 | 回收站
  status: null, // null-all, 1-公开, 2-私密, 3-草稿, 4-定时
})

// 回收站里的「删除」是物理删除: 文章和评论都会被清掉, 和普通 tab 的软删除
// 后果完全不同, 确认文案必须说清楚, 否则管理员以为是再进一次回收站
const isRecycleBin = computed(() => !!extraParams.value.is_delete)
const deleteConfirmText = computed(() => isRecycleBin.value
  ? '回收站里的删除是永久删除，文章和评论都会被清掉，不可恢复。确定删除？'
  : '确定删除该文章吗？')

function updateOrDeleteArticles(ids) {
  // 必须 return, 否则 useCRUD 里 await 到 undefined: 删除成功不提示, 失败也无法捕获
  return extraParams.value.is_delete
    ? api.deleteArticle(ids)
    : api.softDeleteArticle(JSON.parse(ids), true)
}

const { deleting, handleDelete } = useCRUD({
  name: '文章',
  doDelete: updateOrDeleteArticles, // 软删除
  refresh: resetPage => $table.value?.refresh(resetPage),
})

// 筛选栏的三个下拉: 分类 / 标签 / 专栏
const {
  categoryOptions,
  tagOptions,
  seriesOptions,
  categoryError,
  tagError,
  seriesError,
  loadCategoryOptions,
  loadTagOptions,
  loadSeriesOptions,
} = useArticleOptions()

// 行操作 + 批量操作: 置顶、恢复、批量私密 / 草稿 / 分类、立即发布、导出导入
const {
  restoring,
  statusUpdating,
  publishingNow,
  categoryModalVisible,
  batchCategoryId,
  categoryUpdating,
  batchCategoryOptions,
  handleUpdateTop,
  handleRestore,
  handleBatchRestore,
  handleBatchStatus,
  handlePublishNow,
  openBatchCategory,
  handleBatchCategory,
  seriesModalVisible,
  batchSeries,
  seriesUpdating,
  batchSeriesOptions,
  openBatchSeries,
  handleBatchSeries,
  tagModalVisible,
  batchTagIds,
  batchTagMode,
  tagsUpdating,
  batchTagOptions,
  openBatchTags,
  handleBatchTags,
} = useArticleBatch({
  getSelections: () => $table.value?.selections ?? [],
  refresh: resetPage => $table.value?.refresh(resetPage),
  categoryOptions,
  seriesOptions,
  tagOptions,
})

const { exporting, exportArticles, beforeUpload, afterUpload, afterUploadError } = useArticleTransfer({
  refresh: () => $table.value?.handleSearch(),
})

const TAB_NAMES = ['all', 'public', 'secret', 'draft', 'scheduled', 'delete']
// 仪表盘的「回收站文章」带着 ?tab=delete 进来, 直接落在回收站
const initialTab = TAB_NAMES.includes(route.query.tab) ? route.query.tab : 'all'
// 受控: NTabs 的 default-value 只在创建时生效, keep-alive 复用实例时
// 从 ?tab=delete 进来数据切到了回收站, 标签栏却还高亮着「全部」
const currentTab = ref(initialTab)

// 后台列表排序: 不传为置顶优先, created / updated 按对应时间倒序, favorite 按收藏量;
// 定时页签看的是排期, 只保留「发布时间」, 收藏排序在这一页没有意义
const sortOptions = computed(() => [
  { label: '最新创建', value: 'created' },
  { label: '最近更新', value: 'updated' },
  ...(currentTab.value === 'scheduled'
    ? [{ label: '发布时间', value: 'publish' }]
    : [{ label: '收藏最多', value: 'favorite' }]),
])

const baseColumns = createColumns({
  router,
  deleteConfirmText,
  updateTop: handleUpdateTop,
  restore: handleRestore,
  remove: row => handleDelete([row.id], false),
})

// 「定时」页签多一列发布时间: 这一页要看的就是各篇什么时候上线,
// 只挂在状态标签的 hover 提示里太隐蔽。其他页签的 publish_at 全是空,
// 加一列全是「—」反而占地方
const columns = computed(() => (currentTab.value === 'scheduled'
  ? withPublishAtColumn(baseColumns)
  : baseColumns))

// 地址栏的 tab 变了 (浏览器前进/后退、外部带 ?tab= 进入) 时同步筛选。
// 页面实例现在按 route.name 复用, 同页 query 变化不会重挂载, 只靠
// onActivated 等不到已经激活的页面; 离开本页时 route.name 变了, 不跟着重置,
// 保留上次选择 — 页签点回来还是同一个筛选。
const myRouteName = route.name
watch(() => route.query.tab, (tab) => {
  if (route.name !== myRouteName || !TAB_NAMES.includes(tab) || tab === currentTab.value) {
    return
  }
  handleChangeTab(tab)
})

onMounted(() => {
  loadCategoryOptions()
  loadTagOptions()
  loadSeriesOptions()
  handleChangeTab(initialTab)
})

// ! 页面是 keep-alive 的: 切走期间可能有新文章、分类/标签改名或删除;
// 再次激活时连同下拉选项一起刷新, 不能只靠 [写文章] 页跳转时带的参数
let activatedOnce = false
onActivated(() => {
  // 首次挂载之后 activated 也会触发一次, 跳过避免首屏请求两遍
  if (!activatedOnce) {
    activatedOnce = true
    return
  }
  loadCategoryOptions()
  loadTagOptions()
  loadSeriesOptions()
  // keep-alive 会把上次看的标签页一起缓存: 从仪表盘点「回收站文章」进来时,
  // 地址里的 tab 变了要跟着切, 否则还停在「全部」
  const wanted = TAB_NAMES.includes(route.query.tab) ? route.query.tab : ''
  if (wanted && wanted !== currentTab.value) {
    handleChangeTab(wanted)
    return
  }
  // 仪表盘的「收藏量」卡片带 ?sort=favorite 进来: 页面已经缓存过时,
  // 首屏那次的 initialSort 不会再跑, 要按地址里的排序重查
  const wantedSort = ['created', 'updated', 'favorite'].includes(route.query.sort) ? route.query.sort : null
  if (wantedSort !== queryItems.value.sort) {
    queryItems.value.sort = wantedSort
    $table.value?.handleSearch()
    return
  }
  // 留在当前页: 切走再切回同一个筛选条件, 不该把人送回第 1 页
  $table.value?.refresh(false)
})

// 切换标签页: [全部, 公开, 私密, 草稿箱, 定时, 回收站]
// 首屏那次保留地址里的 ?sort=favorite (从仪表盘「收藏量」进来), 之后手动切页签
// 按各页签自己的默认排序; 定时页签始终按发布时间
let firstTabLoad = true
function handleChangeTab(value) {
  currentTab.value = value
  switch (value) {
    case 'all':
      extraParams.value.is_delete = 0
      extraParams.value.status = null
      break
    case 'public':
      extraParams.value.is_delete = 0
      extraParams.value.status = 1
      break
    case 'secret':
      extraParams.value.is_delete = 0
      extraParams.value.status = 2
      break
    case 'draft':
      extraParams.value.is_delete = 0
      extraParams.value.status = 3
      break
    case 'scheduled':
      extraParams.value.is_delete = 0
      extraParams.value.status = 4
      break
    case 'delete':
      extraParams.value.is_delete = 1
      extraParams.value.status = null
      break
  }
  // 定时页签默认按发布时间升序看排期; 切走时清掉, 否则别的页签会按空的 publish_at 排
  if (value === 'scheduled') {
    queryItems.value.sort = 'publish'
  }
  else {
    queryItems.value.sort = firstTabLoad ? initialSort : null
  }
  firstTabLoad = false
  $table.value?.handleSearch()
}

// 排序选完写回地址并重新查询; publish 是定时页签的默认值, 不写进地址
function handleSortChange(value = queryItems.value.sort) {
  // v-model 和这里的监听器谁先执行不保证, 用事件参数兜一层
  queryItems.value.sort = value ?? null
  const query = { ...route.query }
  const sort = queryItems.value.sort
  if (sort && sort !== 'publish') {
    query.sort = sort
  }
  else {
    delete query.sort
  }
  router.replace({ path: route.path, query })
  $table.value?.handleSearch()
}

// 用户主动切换筛选时把 tab 写回地址: keep-alive 页面重新激活 / 从标签栏
// 回来时才能停在最后选择的筛选, 否则会按进来时的 ?tab= 复原
function handleTabChange(value) {
  handleChangeTab(value)
  const query = { ...route.query }
  if (value === 'all') {
    delete query.tab
  }
  else {
    query.tab = value
  }
  // 切页签会按页签默认值重置排序, 地址里的 sort 一起清掉, 避免刷新后又用回旧排序
  delete query.sort
  router.replace({ path: route.path, query })
}
</script>

<template>
  <CommonPage title="文章列表">
    <template #action>
      <NButton type="primary" @click="$router.replace('/article/write')">
        <template #icon>
          <i class="i-material-symbols:add" />
        </template>
        新建文章
      </NButton>
      <!-- 只有「新建文章」是主操作(填充), 其余按钮用 secondary:
           原来四个按钮四种填充色平铺, 看不出主次 -->
      <!-- 回收站里的批量删除是物理删除, 这里给一个批量恢复的出口 -->
      <NButton
        v-if="extraParams.is_delete"
        type="success"
        secondary
        :disabled="!$table?.selections.length"
        :loading="restoring"
        @click="handleBatchRestore($table?.selections)"
      >
        <template #icon>
          <i class="i-material-symbols:restore-from-trash" />
        </template>
        批量恢复
      </NButton>
      <!-- 立即发布只对定时页签有意义: 其他页签里的文章本来就不是待发布状态 -->
      <NPopconfirm
        v-if="!extraParams.is_delete && currentTab === 'scheduled'"
        :disabled="!$table?.selections.length"
        @positive-click="handlePublishNow($table?.selections)"
      >
        <template #trigger>
          <NButton
            secondary
            :disabled="!$table?.selections.length"
            :loading="publishingNow"
          >
            <template #icon>
              <i class="i-mdi:send" />
            </template>
            立即发布
          </NButton>
        </template>
        立即发布选中的定时文章？发布后按现在的时间上线，不再等预约时间。
      </NPopconfirm>
      <NButton
        v-if="!extraParams.is_delete"
        secondary
        :disabled="!$table?.selections.length"
        @click="openBatchCategory"
      >
        <template #icon>
          <i class="i-mdi:folder-move-outline" />
        </template>
        批量改分类
      </NButton>
      <NButton
        v-if="!extraParams.is_delete"
        secondary
        :disabled="!$table?.selections.length"
        @click="openBatchSeries"
      >
        <template #icon>
          <i class="i-mdi:bookshelf" />
        </template>
        批量改专栏
      </NButton>
      <NButton
        v-if="!extraParams.is_delete"
        secondary
        :disabled="!$table?.selections.length"
        @click="openBatchTags"
      >
        <template #icon>
          <i class="i-mdi:tag-multiple-outline" />
        </template>
        批量改标签
      </NButton>
      <!-- 批量改状态只对未删除的文章有意义; 公开需要走编辑器, 不放进批量入口 -->
      <NPopconfirm
        v-if="!extraParams.is_delete"
        :disabled="!$table?.selections.length"
        @positive-click="handleBatchStatus(2, $table?.selections)"
      >
        <template #trigger>
          <NButton
            secondary
            :disabled="!$table?.selections.length"
            :loading="statusUpdating"
          >
            <template #icon>
              <i class="i-mdi:lock-outline" />
            </template>
            批量私密
          </NButton>
        </template>
        确定把选中的文章设为私密吗？
      </NPopconfirm>
      <NPopconfirm
        v-if="!extraParams.is_delete"
        :disabled="!$table?.selections.length"
        @positive-click="handleBatchStatus(3, $table?.selections)"
      >
        <template #trigger>
          <NButton
            secondary
            :disabled="!$table?.selections.length"
            :loading="statusUpdating"
          >
            <template #icon>
              <i class="i-mdi:file-document-edit-outline" />
            </template>
            批量转草稿
          </NButton>
        </template>
        确定把选中的文章转为草稿吗？
      </NPopconfirm>
      <NButton
        type="error"
        secondary
        :disabled="!$table?.selections.length"
        :loading="deleting"
        @click="handleDelete($table?.selections, true, deleteConfirmText)"
      >
        <template #icon>
          <i class="i-material-symbols:recycling-rounded" />
        </template>
        批量删除
      </NButton>
      <NButton
        secondary
        :disabled="!$table?.selections.length"
        :loading="exporting"
        @click="exportArticles($table?.selections)"
      >
        <template #icon>
          <i class="i-mdi:export" />
        </template>
        批量导出
      </NButton>
      <div class="inline-block">
        <NUpload
          :action="apiUrl('/article/import')"
          accept=".md,.markdown,.xml"
          :show-file-list="false"
          multiple
          @before-upload="beforeUpload"
          @finish="afterUpload"
          @error="afterUploadError"
        >
          <NButton secondary>
            <template #icon>
              <i class="i-mdi:import" />
            </template>
            批量导入
          </NButton>
        </NUpload>
      </div>
    </template>

    <NTabs type="line" animated :value="currentTab" @update:value="handleTabChange">
      <template #prefix>
        状态
      </template>
      <NTabPane name="all">
        <template #tab>
          全部
        </template>
      </NTabPane>
      <NTabPane name="public">
        <template #tab>
          公开
        </template>
      </NTabPane>
      <NTabPane name="secret">
        <template #tab>
          私密
        </template>
      </NTabPane>
      <NTabPane name="draft">
        <template #tab>
          草稿箱
        </template>
      </NTabPane>
      <NTabPane name="scheduled">
        <template #tab>
          定时
        </template>
      </NTabPane>
      <NTabPane name="delete">
        <template #tab>
          回收站
        </template>
      </NTabPane>
    </NTabs>

    <CrudTable
      ref="$table"
      v-model:query-items="queryItems"
      :extra-params="extraParams"
      :columns="columns"
      :get-data="api.getArticles"
    >
      <template #queryBar>
        <QueryItem label="标题" :label-width="40" :content-width="180">
          <NInput
            v-model:value="queryItems.title"
            clearable
            type="text"
            placeholder="请输入标题"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
        <QueryItem label="类型" :label-width="40" :content-width="160">
          <NSelect
            v-model:value="queryItems.type"
            clearable
            placeholder="请选择文章类型"
            :options="articleTypeOptions"
            @update:value="$table?.handleSearch()"
          />
        </QueryItem>
        <QueryItem label="分类" :label-width="40" :content-width="160">
          <NSelect
            v-model:value="queryItems.category_id"
            clearable
            filterable
            :placeholder="categoryError ? '分类加载失败，点击重试' : '请选择文章分类'"
            :options="categoryOptions"
            @focus="categoryError && loadCategoryOptions()"
            @update:value="$table?.handleSearch()"
          />
        </QueryItem>
        <QueryItem label="标签" :label-width="40" :content-width="160">
          <NSelect
            v-model:value="queryItems.tag_id"
            clearable
            filterable
            :placeholder="tagError ? '标签加载失败，点击重试' : '请选择文章标签'"
            :options="tagOptions"
            @focus="tagError && loadTagOptions()"
            @update:value="$table?.handleSearch()"
          />
        </QueryItem>
        <QueryItem label="专栏" :label-width="40" :content-width="160">
          <NSelect
            v-model:value="queryItems.series"
            clearable
            filterable
            :placeholder="seriesError ? '专栏加载失败，点击重试' : '请选择文章专栏'"
            :options="seriesOptions"
            @focus="seriesError && loadSeriesOptions()"
            @update:value="$table?.handleSearch()"
          />
        </QueryItem>
        <QueryItem label="排序" :label-width="40" :content-width="150">
          <NSelect
            v-model:value="queryItems.sort"
            clearable
            placeholder="默认排序"
            :options="sortOptions"
            @update:value="handleSortChange"
          />
        </QueryItem>
        <QueryItem label="创建" :label-width="40" :content-width="150">
          <NDatePicker
            v-model:formatted-value="queryItems.date_from"
            value-format="yyyy-MM-dd"
            type="date"
            clearable
            placeholder="起始日期"
            @update:formatted-value="$table?.handleSearch()"
          />
        </QueryItem>
        <QueryItem label="至" :label-width="40" :content-width="150">
          <NDatePicker
            v-model:formatted-value="queryItems.date_to"
            value-format="yyyy-MM-dd"
            type="date"
            clearable
            placeholder="截止日期"
            @update:formatted-value="$table?.handleSearch()"
          />
        </QueryItem>
      </template>
    </CrudTable>
    <!-- 批量改分类: 文章整理时一次把几篇移到同一个分类 -->
    <CrudModal
      v-model:visible="categoryModalVisible"
      title="批量修改分类"
      width="420px"
      :loading="categoryUpdating"
      @save="handleBatchCategory"
    >
      <NForm label-placement="left" :label-width="80">
        <NFormItem label="目标分类">
          <NSelect
            v-model:value="batchCategoryId"
            :options="batchCategoryOptions"
            placeholder="请选择分类"
          />
        </NFormItem>
      </NForm>
    </CrudModal>
    <!-- 批量改专栏: 一次把几篇归到同一个专栏, 或移出专栏 -->
    <CrudModal
      v-model:visible="seriesModalVisible"
      title="批量修改专栏"
      width="420px"
      :loading="seriesUpdating"
      @save="handleBatchSeries"
    >
      <NForm label-placement="left" :label-width="80">
        <NFormItem label="目标专栏">
          <!-- tag: 允许直接输入一个新的专栏名, 整理导入文章时不用先逐篇建专栏 -->
          <NSelect
            v-model:value="batchSeries"
            :options="batchSeriesOptions"
            filterable
            tag
            placeholder="请选择或输入专栏名，选「移出专栏」清空"
          />
        </NFormItem>
      </NForm>
    </CrudModal>
    <!-- 批量改标签: 加 / 移除共用一个弹窗, 工具栏不再多堆一个按钮 -->
    <CrudModal
      v-model:visible="tagModalVisible"
      title="批量修改标签"
      width="460px"
      :loading="tagsUpdating"
      @save="handleBatchTags"
    >
      <NForm label-placement="left" :label-width="80">
        <NFormItem label="操作">
          <NRadioGroup v-model:value="batchTagMode">
            <NRadio value="add">
              添加标签
            </NRadio>
            <NRadio value="remove">
              移除标签
            </NRadio>
          </NRadioGroup>
        </NFormItem>
        <NFormItem label="标签">
          <NSelect
            v-model:value="batchTagIds"
            :options="batchTagOptions"
            multiple
            filterable
            placeholder="请选择标签"
          />
        </NFormItem>
      </NForm>
    </CrudModal>
  </CommonPage>
</template>
