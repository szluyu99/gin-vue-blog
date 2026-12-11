<script setup>
import { NButton, NDatePicker, NImage, NInput, NPopconfirm, NSelect, NTabPane, NTabs, NTag } from 'naive-ui'
import { h, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

import api from '@/api'
import { commentTypeMap, commentTypeOptions } from '@/assets/config'
import CommonPage from '@/components/common/CommonPage.vue'

import CrudTable from '@/components/crud/CrudTable.vue'
import QueryItem from '@/components/crud/QueryItem.vue'
import { useCRUD } from '@/composables'
import { avatarUrl, decodeHtml, formatDate, IMG_PLACEHOLDER } from '@/utils'

defineOptions({ name: '评论管理' })

// 评论挂在哪: 文章标题 / 说说编号 / 友链页
function topicText(row) {
  if (row.type === 1) {
    return row.article?.title ?? '文章已删除'
  }
  return row.type === 3 ? `说说 #${row.topic_id}` : '友链页'
}

const route = useRoute()
const router = useRouter()
const TAB_NAMES = ['all', 'has_review', 'not_review']
// 仪表盘的「待审核评论」带着 ?tab=not_review 进来, 直接落在审核中
const initialTab = TAB_NAMES.includes(route.query.tab) ? route.query.tab : 'all'

onMounted(() => {
  handleChangeTab(initialTab)
})

const $table = ref(null)

// keep-alive 页面: 切回时重新查一次, 期间新增的待审核评论/留言才会出现。
// 首次挂载之后 activated 也会触发一次, 用标记避免首屏请求两遍
let activatedOnce = false
// keep-alive 会把上一个标签页一起缓存下来; 从仪表盘再点待办进来时,
// 地址里的 tab 变了要跟着切, 否则还停在上次看的「全部」
// 受控: default-value 只在创建时生效, keep-alive 复用实例时
// 从 ?tab= 进来数据切了, 标签栏却还高亮着上一个
const currentTab = ref(initialTab)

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
onActivated(() => {
  if (activatedOnce) {
    const wanted = TAB_NAMES.includes(route.query.tab) ? route.query.tab : ''
    if (wanted && wanted !== currentTab.value) {
      handleChangeTab(wanted)
    }
    else {
      // 留在当前页: 切走再切回同一个筛选条件, 不该把人送回第 1 页
      $table.value?.refresh(false)
    }
  }
  activatedOnce = true
})
const queryItems = ref({
  nickname: '',
  article_title: '',
  type: '',
  date_from: null,
  date_to: null,
})
const extraParams = ref({
  is_review: null, // 评论状态: 审核中 | 通过
})

const { deleting, handleDelete } = useCRUD({
  name: '评论',
  doDelete: api.deleteComments,
  refresh: resetPage => $table.value?.refresh(resetPage),
})

// 审核中的行: 连点「通过 / 撤下」或批量按钮时只发一次请求
const reviewing = reactive(new Set())

const columns = [
  { type: 'selection', width: 15, fixed: 'left' },
  {
    title: '头像',
    key: 'avatar',
    width: 40,
    align: 'center',
    // 图片地址对导出的审核台账没意义, 留一列空的反而碍事
    hideInExcel: true,
    render(row) {
      return h(NImage, {
        'alt': `${row.user?.info?.nickname ?? '用户'}的头像`,
        'height': 40,
        'imgProps': { style: { 'border-radius': '3px' } },
        'src': avatarUrl(row.user?.info?.avatar),
        'fallback-src': IMG_PLACEHOLDER, // 加载失败时用内联占位图, 不再请求外网
        'show-toolbar-tooltip': true,
      })
    },
  },
  {
    title: '评论人',
    key: 'nickname',
    width: 50,
    align: 'center',
    ellipsis: { tooltip: true },
    exportValue: row => row.user?.info?.nickname || '',
    render(row) {
      return h('span', row.user?.info?.nickname || '无')
    },
  },
  {
    title: '所属',
    key: 'article',
    width: 80,
    align: 'center',
    ellipsis: { tooltip: true },
    exportValue: row => topicText(row),
    // 文章评论显示标题 (点开是写作页), 说说 / 友链评论没有对应文章
    render(row) {
      if (row.type === 1 && row.article) {
        // 用 RouterLink 而不是 <a onClick>: 没有 href 的 a 不可聚焦,
        // 键盘用户到不了, 也没法中键新开或复制链接
        return h(
          RouterLink,
          { to: `/article/write/${row.article.id}`, class: 'hover:text-primary' },
          () => row.article.title,
        )
      }
      return h('span', { class: 'text-subtle' }, topicText(row))
    },
  },
  {
    title: '回复对象',
    // 这里的 key 只用于导出(CrudTable 按 item[key] 取值), 展示走 render
    key: 'reply_user',
    width: 50,
    align: 'center',
    exportValue: row => row.reply_user?.info?.nickname || '',
    render(row) {
      return h('span', row.reply_user?.info?.nickname || '-')
    },
  },
  {
    title: '评论内容',
    key: 'content',
    width: 140,
    align: 'center',
    ellipsis: { tooltip: true },
    // 库里存的是转义过的文本, 列表和导出都还原一下
    exportValue: row => decodeHtml(row.content),
    render(row) {
      return h('span', decodeHtml(row.content))
    },
  },
  {
    title: '评论时间',
    key: 'created_at',
    align: 'center',
    width: 60,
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
    title: '状态',
    key: 'is_review',
    width: 50,
    align: 'center',
    exportValue: row => (row.is_review ? '通过' : '审核中'),
    render(row) {
      return h(
        NTag,
        { type: row.is_review ? 'success' : 'error' },
        { default: () => (row.is_review ? '通过' : '审核中') },
      )
    },
  },
  {
    title: '来源',
    key: 'type',
    width: 50,
    align: 'center',
    exportValue: row => commentTypeMap[row.type]?.name ?? '未知',
    render(row) {
      // 后端新增评论类型时前端的映射表可能还没跟上, 不能直接取 .tag
      const type = commentTypeMap[row.type]
      return h(
        NTag,
        { type: type?.tag ?? 'default' },
        { default: () => type?.name ?? '未知' },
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
        row.is_review
          ? h(
              NButton,
              {
                size: 'small',
                type: 'warning',
                style: 'margin-left: 15px;',
                loading: reviewing.has(row.id),
                disabled: reviewing.has(row.id),
                onClick: () => handleUpdateReview([row.id], false),
              },
              {
                default: () => '撤下',
                icon: () => h('i', { class: 'i-mi:circle-error' }),
              },
            )
          : h(
              NButton,
              {
                size: 'small',
                type: 'success',
                style: 'margin-left: 15px;',
                loading: reviewing.has(row.id),
                disabled: reviewing.has(row.id),
                onClick: () => handleUpdateReview([row.id], true),
              },
              {
                default: () => '通过',
                icon: () => h('i', { class: 'i-mi:circle-check' }),
              },
            ),
        h(
          NPopconfirm,
          { onPositiveClick: () => handleDelete([row.id], false) },
          {
            trigger: () =>
              h(
                NButton,
                { size: 'small', type: 'error', style: 'margin-left: 15px;' },
                { default: () => '删除', icon: () => h('i', { class: 'i-material-symbols:delete-outline' }) },
              ),
            default: () => h('div', {}, '确定删除该条评论吗?'),
          },
        ),
      ]
    },
  },
]

// 导出全部筛选结果: 表格每页 10 条, 只导当前页会静默漏掉后面的审核记录。
// 后端 page_size 上限 100, 按 100 一页循环取到 total 为止
async function fetchAllForExport() {
  const rows = []
  for (let page = 1; ; page++) {
    const resp = await api.getComments({
      ...queryItems.value,
      ...extraParams.value,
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

// 修改评论审核
async function handleUpdateReview(ids, is_review) {
  if (!ids.length) {
    window.$message.info('请选择要审核的数据')
    return
  }
  if (ids.some(id => reviewing.has(id))) {
    return
  }
  ids.forEach(id => reviewing.add(id))
  // 失败时拦截器已经弹过提示, 这里只要别让列表刷新和成功提示误报
  try {
    await api.updateCommentReview(ids, is_review)
  }
  catch (err) {
    console.error(err)
    return
  }
  finally {
    ids.forEach(id => reviewing.delete(id))
  }
  window.$message?.success(is_review ? '审核成功' : '撤下成功')
  // 留在当前页: 只审核了这几条, 不该把用户送回第 1 页
  $table.value?.refresh(false)
}

// 切换标签页: [全部, 通过, 审核中]
function handleChangeTab(value) {
  currentTab.value = value
  switch (value) {
    case 'all':
      extraParams.value.is_review = null
      break
    case 'has_review': // 通过
      extraParams.value.is_review = true
      break
    case 'not_review': // 审核中
      extraParams.value.is_review = false
      break
  }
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
  router.replace({ path: route.path, query })
}
</script>

<template>
  <CommonPage title="评论管理">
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
          <span class="i-material-symbols:recycling-rounded" />
        </template>
        批量删除
      </NButton>
      <NButton
        type="success"
        :loading="reviewing.size > 0"
        :disabled="!$table?.selections.length || reviewing.size > 0"
        @click="handleUpdateReview($table.selections, true)"
      >
        <template #icon>
          <span class="i-ic:outline-approval" />
        </template>
        批量通过
      </NButton>
      <NButton
        type="warning"
        :loading="reviewing.size > 0"
        :disabled="!$table?.selections.length || reviewing.size > 0"
        @click="handleUpdateReview($table.selections, false)"
      >
        <template #icon>
          <span class="i-mi:circle-error" />
        </template>
        批量撤下
      </NButton>
    </template>
    <NTabs
      type="line"
      animated
      :value="currentTab"
      @update:value="handleTabChange"
    >
      <template #prefix>
        状态
      </template>
      <NTabPane name="all">
        <template #tab>
          全部
        </template>
      </NTabPane>
      <NTabPane name="has_review">
        <template #tab>
          通过
        </template>
      </NTabPane>
      <NTabPane name="not_review">
        <template #tab>
          审核中
        </template>
      </NTabPane>
    </NTabs>
    <CrudTable
      ref="$table"
      v-model:query-items="queryItems"
      :extra-params="extraParams"
      :columns="columns"
      :export-all="fetchAllForExport"
      export-name="评论"
      :get-data="api.getComments"
    >
      <template #queryBar>
        <QueryItem label="用户" :label-width="40" :content-width="180">
          <NInput
            v-model:value="queryItems.nickname"
            clearable
            type="text"
            placeholder="请输入用户昵称"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
        <QueryItem label="文章" :label-width="40" :content-width="180">
          <NInput
            v-model:value="queryItems.article_title"
            clearable
            type="text"
            placeholder="请输入所属文章标题"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
        <QueryItem label="评论于" :label-width="56" :content-width="150">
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
        <QueryItem label="来源" :label-width="40" :content-width="160">
          <NSelect
            v-model:value="queryItems.type"
            clearable
            filterable
            placeholder="请选择评论来源"
            :options="commentTypeOptions"
            @update:value="$table?.handleSearch()"
          />
        </QueryItem>
      </template>
    </CrudTable>
  </CommonPage>
</template>
