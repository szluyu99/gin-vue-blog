<script setup>
import { NButton, NDatePicker, NInput, NPopconfirm, NTag } from 'naive-ui'
import { h, onMounted, ref } from 'vue'

import api from '@/api'
import CommonPage from '@/components/common/CommonPage.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import QueryItem from '@/components/crud/QueryItem.vue'
import { useCRUD } from '@/composables'
import { formatDate } from '@/utils'

defineOptions({ name: '登录日志' })

const $table = ref(null)
const queryItems = ref({
  keyword: '',
  date_from: null, // 登录起始日期, yyyy-MM-dd
  date_to: null, // 登录截止日期, yyyy-MM-dd
})

const { deleting, handleDelete } = useCRUD({
  name: '登录日志',
  doDelete: api.deleteLoginLogs,
  refresh: resetPage => $table.value?.refresh(resetPage),
})

onMounted(() => {
  $table.value?.handleSearch()
})

// 导出全部筛选结果: 表格每页 10 条, 只导当前页会漏掉后面几天的登录记录。
// 后端 page_size 上限 100, 按 100 一页循环取到 total 为止
async function fetchAllForExport() {
  const rows = []
  for (let page = 1; ; page++) {
    const resp = await api.getLoginLogs({
      ...queryItems.value,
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

// 与后端 model.LOGIN_SUCCESS / LOGIN_FAIL 对应
const STATUS_SUCCESS = 1

const columns = [
  { type: 'selection', width: 15, fixed: 'left' },
  { title: '用户名', key: 'username', width: 100, align: 'center', ellipsis: { tooltip: true } },
  {
    title: '昵称',
    key: 'nickname',
    width: 80,
    align: 'center',
    ellipsis: { tooltip: true },
    render(row) {
      // 登录失败时拿不到昵称(用户可能都不存在)
      return h('span', row.nickname || '-')
    },
  },
  {
    title: '状态',
    key: 'status',
    width: 50,
    align: 'center',
    exportValue: row => (row.status === STATUS_SUCCESS ? '成功' : '失败'),
    render(row) {
      const success = row.status === STATUS_SUCCESS
      return h(
        NTag,
        { type: success ? 'success' : 'error' },
        { default: () => (success ? '成功' : '失败') },
      )
    },
  },
  {
    title: '失败原因',
    key: 'message',
    width: 100,
    align: 'center',
    ellipsis: { tooltip: true },
    render(row) {
      return h('span', row.message || '-')
    },
  },
  { title: '登录IP', key: 'ip_address', width: 90, align: 'center', ellipsis: { tooltip: true } },
  { title: '登录地址', key: 'ip_source', width: 90, align: 'center', ellipsis: { tooltip: true } },
  {
    title: '登录时间',
    key: 'created_at',
    width: 80,
    align: 'center',
    exportValue: row => formatDate(row.created_at, 'YYYY-MM-DD HH:mm:ss'),
    render(row) {
      return h(
        NButton,
        { size: 'small', type: 'text', ghost: true },
        {
          default: () => formatDate(row.created_at, 'YYYY-MM-DD HH:mm:ss'),
          icon: () => h('i', { class: 'i-mdi:clock-time-three-outline' }),
        },
      )
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 60,
    align: 'center',
    fixed: 'right',
    hideInExcel: true,
    render(row) {
      return h(
        NPopconfirm,
        { onPositiveClick: () => handleDelete([row.id], false) },
        {
          trigger: () => h(
            NButton,
            { size: 'small', quaternary: true, type: 'error' },
            {
              default: () => '删除',
              icon: () => h('i', { class: 'i-material-symbols:delete-outline' }),
            },
          ),
          default: () => h('div', {}, '确定删除该条登录日志吗?'),
        },
      )
    },
  },
]
</script>

<template>
  <CommonPage title="登录日志">
    <template #action>
      <NButton type="primary" secondary :loading="$table?.exporting" @click="$table?.handleExport()">
        <template #icon>
          <i class="i-mdi:download" />
        </template>
        导出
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
      :export-all="fetchAllForExport"
      export-name="登录日志"
      :get-data="api.getLoginLogs"
    >
      <template #queryBar>
        <QueryItem label="关键字" :label-width="60" :content-width="200">
          <NInput
            v-model:value="queryItems.keyword"
            clearable
            type="text"
            placeholder="用户名 / 昵称 / IP"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
        <QueryItem label="登录时间" :label-width="60" :content-width="150">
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
  </CommonPage>
</template>
