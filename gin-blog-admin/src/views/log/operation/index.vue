<script setup>
import { useClipboard } from '@vueuse/core'
import hljs from 'highlight.js/lib/core'
import json from 'highlight.js/lib/languages/json'
import { NButton, NCode, NDatePicker, NForm, NFormItem, NInput, NPopconfirm, NTag } from 'naive-ui'
import { h, onMounted, ref } from 'vue'

import api from '@/api'
import CommonPage from '@/components/common/CommonPage.vue'
import CrudModal from '@/components/crud/CrudModal.vue'
import CrudTable from '@/components/crud/CrudTable.vue'

import QueryItem from '@/components/crud/QueryItem.vue'
import { useCRUD } from '@/composables'
import { formatDate, formatJson } from '@/utils'

defineOptions({ name: '操作日志' })

// NCode 需要 highlight.js 实例, 只有本页用到, 所以不放在 App.vue 的 NConfigProvider 上
hljs.registerLanguage('json', json)

// 请求方法对应不同类型的标签 (计算属性传参)
function tagType(type) {
  switch (type) {
    case 'GET':
      return 'info'
    case 'POST':
      return 'success'
    case 'PUT':
      return 'warning'
    case 'DELETE':
      return 'error'
    default:
      return 'info'
  }
}

const $table = ref(null)
const queryItems = ref({
  keyword: '',
  date_from: null, // 操作起始日期, yyyy-MM-dd
  date_to: null, // 操作截止日期, yyyy-MM-dd
})

const {
  modalVisible,
  modalLoading,
  deleting,
  handleDelete,
  modalForm,
  modalFormRef,
  handleView,
} = useCRUD({
  name: '日志',
  doDelete: api.deleteOperationLogs,
  refresh: resetPage => $table.value?.refresh(resetPage),
})

onMounted(() => {
  $table.value?.handleSearch()
})

// 导出全部筛选结果: 表格每页 10 条, 只导当前页会漏掉后面的操作记录。
// 后端 page_size 上限 100, 按 100 一页循环取到 total 为止
async function fetchAllForExport() {
  const rows = []
  for (let page = 1; ; page++) {
    const resp = await api.getOperationLogs({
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

const columns = [
  { type: 'selection', width: 20, fixed: 'left' },
  { title: '系统模块', key: 'opt_module', width: 70, align: 'center', ellipsis: { tooltip: true } },
  { title: '操作类型', key: 'opt_type', width: 70, align: 'center', ellipsis: { tooltip: true } },
  // { title: '操作描述', key: 'opt_desc', width: 80, align: 'center', ellipsis: { tooltip: true } },
  {
    title: '请求方法',
    key: 'request_method',
    width: 80,
    align: 'center',
    ellipsis: { tooltip: true },
    render(row) {
      return h(
        NTag,
        { type: tagType(row.request_method) }, // 注意这里使用计算属性
        { default: () => row.request_method },
      )
    },
  },
  { title: '操作人员', key: 'nickname', width: 80, align: 'center', ellipsis: { tooltip: true } },
  { title: '登录IP', key: 'ip_address', width: 80, align: 'center', ellipsis: { tooltip: true } },
  { title: '登录地址', key: 'ip_source', width: 80, align: 'center', ellipsis: { tooltip: true } },
  {
    title: '发布时间',
    key: 'created_at',
    align: 'center',
    width: 80,
    exportValue: row => formatDate(row.created_at),
    render(row) {
      return h(
        NButton,
        { size: 'small', type: 'text', ghost: true },
        {
          default: () => formatDate(row.created_at),
          icon: () => h('i', { class: 'i-mdi:update' }),
        },
      )
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 120,
    align: 'center',
    fixed: 'right',
    hideInExcel: true,
    render(row) {
      return [
        h(
          NButton,
          {
            size: 'small',
            quaternary: true,
            type: 'info',
            onClick: () => handleView(row),
          },
          {
            default: () => '查看',
            icon: () => h('i', { class: 'i-ic:outline-remove-red-eye' }),
          },
        ),
        h(
          NPopconfirm,
          { onPositiveClick: () => handleDelete([row.id], false) },
          {
            trigger: () =>
              h(
                NButton,
                {
                  size: 'small',
                  quaternary: true,
                  type: 'error',
                  style: 'margin-left: 15px;',
                },
                {
                  default: () => '删除',
                  icon: () => h('i', { class: 'i-material-symbols:delete-outline' }),
                },
              ),
            default: () => h('div', {}, '确定删除该日志吗?'),
          },
        ),
      ]
    },
  },
]

// copy 在 setup 里创建一次: 原来每次点击都新建一个 useClipboard 实例
const { copy } = useClipboard()
function copyFormatCode(code) {
  copy(formatJson(code))
  window.$message.success('内容已复制到剪切板!')
}
</script>

<template>
  <CommonPage title="操作日志">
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
      export-name="操作日志"
      :get-data="api.getOperationLogs"
    >
      <template #queryBar>
        <QueryItem label="模块名" :label-width="50">
          <NInput
            v-model:value="queryItems.keyword"
            clearable
            type="text"
            placeholder="请输入模块名或描述"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
        <QueryItem label="操作时间" :label-width="60" :content-width="150">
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

    <!-- width 直接进 CrudModal 的 :style, 原来写的 "full" 不是合法 CSS 值,
         会被浏览器丢弃并回落到默认 600px, 两段 JSON 挤在窄弹窗里 -->
    <CrudModal
      v-model:visible="modalVisible"
      title="日志详情"
      :show-footer="false"
      :loading="modalLoading"
      width="900px"
    >
      <NForm
        ref="modalFormRef"
        label-placement="left"
        label-align="left"
        :label-width="90"
        :model="modalForm"
      >
        <NFormItem label="操作模块: " path="opt_module">
          {{ modalForm.opt_module }}
        </NFormItem>
        <NFormItem label="请求地址: " path="opt_url">
          {{ modalForm.opt_url }}
        </NFormItem>
        <NFormItem label="请求方法: " path="request_method">
          <NTag :type="tagType(modalForm.request_method)">
            {{ modalForm.request_method }}
          </NTag>
        </NFormItem>
        <NFormItem label="操作类型: " path="opt_type">
          {{ modalForm.opt_type }}
        </NFormItem>
        <NFormItem label="操作方法: " path="opt_method">
          <NCode
            :code="modalForm.opt_method"
            code-wrap
            language="json"
            :hljs="hljs"
          />
        </NFormItem>
        <NFormItem label="操作人员: " path="nickname">
          {{ modalForm.nickname }}
        </NFormItem>
        <NFormItem label="请求参数: " path="request_param">
          <NCode
            class="word-wrap cursor-pointer p-7"
            :code="formatJson(modalForm.request_param)"
            language="json"
            :hljs="hljs"
            @click="copyFormatCode(modalForm.request_param)"
          />
        </NFormItem>
        <NFormItem label="返回数据: " path="response_data">
          <NCode
            class="cursor-pointer p-7"
            :code="formatJson(modalForm.response_data)"
            language="json"
            :hljs="hljs"
            @click="copyFormatCode(modalForm.response_data)"
          />
        </NFormItem>
      </NForm>
    </CrudModal>
  </CommonPage>
</template>
