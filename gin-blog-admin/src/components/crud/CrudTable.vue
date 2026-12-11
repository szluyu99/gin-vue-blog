<script setup>
import { NAlert, NButton, NDataTable, NSpace } from 'naive-ui'
import { computed, nextTick, reactive, ref } from 'vue'
import { downloadBlob } from '@/utils'
import { isImeComposing } from '@/utils/ime'
import { latestOnly } from '@/utils/latest'

const props = defineProps({
  /** 是否不设定列的分割线 */
  singleLine: { type: Boolean, default: false },
  /** true: 后端分页 false: 前端分页 */
  remote: { type: Boolean, default: true },
  /** 是否分页 */
  isPagination: { type: Boolean, default: true },
  /** 表格内容的横向宽度; 不传时按列宽合计计算 */
  scrollX: { type: Number, default: 0 },
  /** 主键 name */
  rowKey: { type: String, default: 'id' },
  /** 需要展示的列 */
  columns: { type: Array, required: true },
  /** queryBar 中的参数 */
  queryItems: {
    type: Object,
    default() { return {} },
  },
  /** 补充参数（可选） */
  extraParams: {
    type: Object,
    default() { return {} },
  },
  /**
   * TODO: 如果想要同时有 url 和 body, 怎么处理
   * 获取数据的请求 API
   */
  getData: {
    type: Function,
    required: true,
  },
  /**
   * 导出时取全部筛选结果（不只是当前页）。不传时导出当前页。
   * 分页列表的导出按钮必须传: 否则超过一页的数据会被静默漏掉
   */
  exportAll: {
    type: Function,
    default: null,
  },
  /** 导出的文件名(不含扩展名)。不传时是通用的「数据报表」 */
  exportName: {
    type: String,
    default: '数据报表',
  },
})

const emit = defineEmits(['update:queryItems', 'checked', 'dataChange', 'sorterChange'])

const loading = ref(false) // 加载
// 接口失败时表格清空, 但不能再显示成「共 0 条」: 留一个错误条和重试入口
const loadError = ref(false)
const selections = ref([]) // 多选的 rowKey
const tableData = ref([]) // 表格数据
// 导出在途: exceljs 首次触发要动态 import, 慢网下连点会生成两份文件
const exporting = ref(false)
const initQuery = { ...props.queryItems }

// 表格最小宽度: 以前所有表都写死 1200px, 分类管理（≈400px 的列）、用户列表
// 这类窄表在平板 / 小笔记本上也被撑出大片横向滚动条, 中间的创建日期、登录 IP
// 藏到滚动区外。现在按列宽合计: 列窄就让表格自适应容器, 列多才允许横向滚动。
// 没写 width 的列按 100px 估一个, 避免把滚动宽算得太小把内容挤扁
const tableScrollX = computed(() => {
  if (props.scrollX) {
    return props.scrollX
  }
  const sum = props.columns.reduce((acc, col) => acc + (Number(col.width) || 100), 0)
  return sum > 900 ? sum : undefined
})

// 分页配置
// ! 翻页只能有一个入口: naive-ui 内部的 mergedOnUpdatePage 会先调 pagination.onChange
// ! 再触发组件的 onUpdate:page, 两处都发请求的话每次翻页会请求两次, 且慢的响应会覆盖新的
const pagination = reactive({
  page: 1,
  pageSize: 10,
  showSizePicker: true,
  pageSizes: [5, 10, 20],
  onUpdatePageSize: (pageSize) => {
    pagination.page = 1
    pagination.pageSize = pageSize
    handleQuery()
  },
  prefix({ itemCount }) {
    return `共 ${itemCount} 条`
  },
})

// 快速切换筛选 / 翻页时, 慢回来的旧请求不能把别的条件下的数据填进表格, 见 utils/latest.js
const latest = latestOnly()

async function handleQuery() {
  const isLatest = latest()
  selections.value = [] // 重置选中
  // loadError 留到请求成功再清: 失败后点「重新加载」时先清掉会立刻切回
  // 空表格和「共 0 条」的分页, 看起来像数据真的没了

  try {
    loading.value = true
    let paginationParams = {}
    // 如果非分页模式或者使用前端分页, 则无需传分页参数
    if (props.isPagination && props.remote) {
      paginationParams = {
        page_num: pagination.page,
        page_size: pagination.pageSize,
      }
    }
    const { data } = await props.getData({
      ...props.queryItems,
      ...props.extraParams,
      ...paginationParams,
    })
    if (!isLatest()) {
      return
    }
    // data 为 null 时原来会在 data.length 上抛 TypeError, 又被下面的空 catch 吞掉,
    // 表现是「点了搜索什么都没发生」。这里显式当成空列表处理
    const list = data?.page_data ?? data ?? []
    loadError.value = false
    tableData.value = Array.isArray(list) ? list : []
    pagination.itemCount = data?.total ?? tableData.value.length

    // 删掉当前页最后一条后停在空页: 退一页重新查。
    // 有数据说明是页码超出 (不是筛选后确实为空), 退到第一页还空就停, 不会死循环
    if (props.isPagination && props.remote && !tableData.value.length
      && pagination.page > 1 && pagination.itemCount > 0) {
      pagination.page -= 1
      handleQuery()
    }
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    console.error(err)
    // 全局拦截器已经弹过一次错误提示, 这里只保留常驻的错误条
    loadError.value = true
    tableData.value = []
    pagination.itemCount = 0
  }
  finally {
    if (isLatest()) {
      emit('dataChange', tableData.value)
      loading.value = false
    }
  }
}

function handleSearch(event) {
  // 中文输入法组词时按回车是在选词, 不能顺手把表格刷一遍
  if (isImeComposing(event)) {
    return
  }
  pagination.page = 1 // 回到第 1 页
  handleQuery()
}

// 增删改后的刷新: 默认留在当前页, 只有新增要回第 1 页 (新记录一般排在最前面)。
// 删掉当前页最后一条时 handleQuery 会自己退一页, 不用每次都把用户送回开头
function refresh(resetPage = false) {
  if (resetPage) {
    pagination.page = 1
  }
  return handleQuery()
}

async function handleReset() {
  const queryItems = { ...props.queryItems } // 重置搜索参数
  for (const key in queryItems) {
    queryItems[key] = null // 注意类型
  }
  emit('update:queryItems', { ...queryItems, ...initQuery })
  await nextTick()
  pagination.page = 1 // 回到第 1 页
  handleQuery()
}

function onPageChange(currentPage) {
  pagination.page = currentPage
  props.remote && handleQuery()
}

function onChecked(rowKeys) {
  selections.value = rowKeys
  // 包含 selection
  if (props.columns.some(item => item.type === 'selection')) {
    emit('checked', rowKeys)
  }
}

function onSorterChange(sorter) {
  emit('sorterChange', sorter)
}

async function handleExport(columns = props.columns, data = null) {
  if (exporting.value) {
    return
  }
  // 当前页没有数据、也没配置 exportAll 时不用往下走
  if (!data && !props.exportAll && !tableData.value.length) {
    return window.$message.warning('没有数据')
  }
  exporting.value = true
  // exceljs 不提供浏览器端下载, 需自行生成 Blob 触发
  // 本函数为 async, 失败时的 rejection 不会被 Vue 的错误处理捕获, 故在此兜住
  try {
    // 分页列表传了 exportAll: 导出全部筛选结果, 不能只导当前 10 行
    const rows = data ?? (props.exportAll ? await props.exportAll() : tableData.value)
    if (!rows?.length) {
      return window.$message.warning('没有数据')
    }
    // 只导出有 key 的数据列: 操作列之类的 exportValue 列保持原样
    const columnsData = columns.filter(item => !!item.title && !!item.key && !item.hideInExcel)
    const thData = columnsData.map(item => item.title)
    // 列上可以给 exportValue(row): 值是对象 (如 article) 时导出成可读文本, 不然表格里是 [object Object]
    const trData = rows.map(row => columnsData.map(col => col.exportValue ? col.exportValue(row) : row[col.key]))

    // exceljs 体积较大(gzip 后约 300KB), 点击导出时才加载, 不进入首屏
    const { default: ExcelJS } = await import('exceljs')
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('数据报表')
    sheet.addRows([thData, ...trData])

    const buffer = await workbook.xlsx.writeBuffer()
    // 统一走 downloadBlob: 它会先把临时链接挂进文档再点击 (Firefox 不下载游离
    // 链接), 并等浏览器拿到文件后再释放 blob 地址。原来在 click 后立即 release,
    // 慢一点的浏览器会拿到一个已经释放的地址, 下载直接失败
    downloadBlob(new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }), `${props.exportName}.xlsx`)
  }
  catch {
    window.$message.error('导出失败')
  }
  finally {
    exporting.value = false
  }
}

defineExpose({
  handleQuery,
  handleSearch,
  handleReset,
  refresh,
  handleExport,
  exporting,
  selections,
  tableData,
})
</script>

<template>
  <div
    v-if="$slots.queryBar"
    class="mb-7 min-h-[60px] flex items-start justify-between border border-gray-200 border-gray-400 rounded-2 border-solid bg-gray-50 p-3.5 dark:bg-black dark:bg-opacity-5"
  >
    <NSpace wrap :size="[35, 15]">
      <slot name="queryBar" />
    </NSpace>
    <div class="flex-shrink-0 space-x-4">
      <NButton ghost type="primary" @click="handleReset">
        <template #icon>
          <i class="i-lucide:rotate-ccw" />
        </template>
        重置
      </NButton>
      <NButton type="primary" @click="handleSearch">
        <template #icon>
          <i class="i-fe:search" />
        </template>
        搜索
      </NButton>
      <!-- TODO: 添加额外的插槽，让用户可以自定义按钮 -->
    </div>
  </div>
  <NAlert v-if="loadError" type="error" class="mb-4" title="数据加载失败">
    <div class="flex items-center justify-between gap-4">
      <span>请检查网络或服务状态后重试。</span>
      <NButton size="small" :loading="loading" :disabled="loading" @click="handleQuery">
        {{ loading ? '加载中' : '重新加载' }}
      </NButton>
    </div>
  </NAlert>
  <NDataTable
    v-if="!loadError"
    :remote="remote"
    :loading="loading"
    :scroll-x="tableScrollX"
    :columns="columns"
    :data="tableData"
    :row-key="(row) => row[rowKey]"
    :single-line="singleLine"
    :pagination="isPagination ? pagination : false"
    :checked-row-keys="selections"
    @update:checked-row-keys="onChecked"
    @update:page="onPageChange"
    @update:sorter="onSorterChange"
  />
</template>
