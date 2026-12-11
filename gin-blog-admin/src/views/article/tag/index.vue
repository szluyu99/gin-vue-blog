<script setup>
import { NButton, NForm, NFormItem, NInput, NPopconfirm, NTag } from 'naive-ui'
import { h, nextTick, onMounted, ref } from 'vue'

import api from '@/api'
import CommonPage from '@/components/common/CommonPage.vue'
import CrudModal from '@/components/crud/CrudModal.vue'
import CrudTable from '@/components/crud/CrudTable.vue'

import QueryItem from '@/components/crud/QueryItem.vue'
import { useCRUD } from '@/composables'
import { formatDate } from '@/utils'
import { FIELD_LIMITS } from '@/utils/limits'

defineOptions({ name: '标签管理' })

const $table = ref(null)
const queryItems = ref({
  keyword: '',
})

onMounted(() => {
  $table.value?.handleSearch()
})

const {
  modalVisible,
  modalTitle,
  modalLoading,
  handleAdd,
  deleting,
  handleDelete,
  handleEdit,
  handleSave,
  modalForm,
  modalFormRef,
} = useCRUD({
  name: '标签',
  initForm: {},
  doCreate: api.saveOrUpdateTag,
  doDelete: api.deleteTag,
  doUpdate: api.saveOrUpdateTag,
  refresh: resetPage => $table.value?.refresh(resetPage),
})

const sortParams = ref({})

const columns = [
  { type: 'selection', width: 15, fixed: 'left' },
  {
    title: '标签名',
    key: 'name',
    width: 100,
    align: 'center',
    sorter: true,
    render(row) {
      return h(NTag, { type: 'info' }, { default: () => row.name })
    },
  },
  {
    title: '文章量',
    key: 'article_count',
    width: 30,
    align: 'center',
    sorter: true,
  },
  {
    title: '创建日期',
    key: 'created_at',
    width: 80,
    align: 'center',
    sorter: true,
    exportValue: row => formatDate(row.created_at),
    render(row) {
      return h(
        NButton,
        { size: 'small', type: 'text', ghost: true },
        {
          default: () => formatDate(row.created_at),
          icon: () => h('i', { class: 'i-mdi:clock-time-three-outline' }),
        },
      )
    },
  },
  {
    title: '更新日期',
    key: 'updated_at',
    width: 80,
    align: 'center',
    sorter: true,
    exportValue: row => formatDate(row.updated_at),
    render(row) {
      return h(
        NButton,
        { size: 'small', type: 'text', ghost: true },
        {
          default: () => formatDate(row.updated_at),
          icon: () => h('i', { class: 'i-mdi:update' }),
        },
      )
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 100,
    align: 'center',
    fixed: 'right',
    hideInExcel: true,
    render(row) {
      return [
        h(
          NButton,
          { size: 'small', type: 'primary', onClick: () => handleEdit(row) },
          { default: () => '编辑', icon: () => h('i', { class: 'i-material-symbols:edit-outline' }) },
        ),
        h(
          NPopconfirm,
          { onPositiveClick: () => handleDelete([row.id], false) },
          {
            trigger: () => h(
              NButton,
              { size: 'small', type: 'error', style: 'margin-left: 15px;' },
              { default: () => '删除', icon: () => h('i', { class: 'i-material-symbols:delete-outline' }) },
            ),
            default: () => h('div', {}, [
              h('div', {}, '确定删除该标签吗?'),
              // 回收站里的文章不挡删除, 标签关联会被清掉, 删除前说清楚
              h('div', { class: 'mt-1 text-xs text-gray-500' }, '回收站里的文章会去掉这个标签'),
            ]),
          },
        ),
      ]
    },
  },
]

// 导出全部筛选结果: 表格每页 10 条, 只导当前页会漏掉后面的标签。
// 后端 page_size 上限 100, 按 100 一页循环取到 total 为止
async function fetchAllForExport() {
  const rows = []
  for (let page = 1; ; page++) {
    const resp = await api.getTags({
      ...queryItems.value,
      ...sortParams.value,
      page_num: page,
      page_size: 100,
    })
    const data = resp.data?.page_data ?? []
    rows.push(...data)
    if (!data.length || rows.length >= (resp.data?.total ?? 0)) {
      return rows
    }
  }
}

async function handleSorterChange(sorter) {
  if (!sorter || !sorter.order) {
    sortParams.value = {}
  }
  else {
    sortParams.value = {
      order_by: sorter.columnKey,
      order: sorter.order === 'ascend' ? 'asc' : 'desc',
    }
  }
  // 等 extraParams prop 传给表格后再请求, 否则这次会带着旧的排序参数
  await nextTick()
  $table.value?.handleSearch()
}
</script>

<template>
  <CommonPage title="标签管理">
    <template #action>
      <NButton type="primary" secondary :loading="$table?.exporting" @click="$table?.handleExport()">
        <template #icon>
          <i class="i-mdi:download" />
        </template>
        导出
      </NButton>
      <NButton type="primary" @click="handleAdd">
        <template #icon>
          <i class="i-material-symbols:add" />
        </template>
        新建标签
      </NButton>
      <NButton
        type="error"
        :disabled="!$table?.selections.length"
        :loading="deleting"
        @click="handleDelete($table?.selections)"
      >
        <template #icon>
          <span class="i-material-symbols:playlist-remove" />
        </template>
        批量删除
      </NButton>
    </template>

    <CrudTable
      ref="$table"
      v-model:query-items="queryItems"
      :columns="columns"
      :extra-params="sortParams"
      :export-all="fetchAllForExport"
      export-name="标签"
      :get-data="api.getTags"
      @sorter-change="handleSorterChange"
    >
      <template #queryBar>
        <QueryItem label="标签名" :label-width="50">
          <NInput
            v-model:value="queryItems.keyword"
            clearable
            type="text"
            placeholder="请输入标签名"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
      </template>
    </CrudTable>

    <CrudModal
      v-model:visible="modalVisible"
      :title="modalTitle"
      :loading="modalLoading"
      @save="handleSave"
    >
      <NForm
        ref="modalFormRef"
        label-placement="left"
        label-align="left"
        :label-width="80"
        :model="modalForm"
      >
        <NFormItem
          label="文章标签"
          path="name"
          :rule="{ required: true, message: '请输入标签名称', trigger: ['input', 'blur'] }"
        >
          <NInput
            v-model:value="modalForm.name"
            :maxlength="FIELD_LIMITS.tagName"
            placeholder="请输入标签名称"
            clearable
          />
        </NFormItem>
      </NForm>
    </CrudModal>
  </CommonPage>
</template>
