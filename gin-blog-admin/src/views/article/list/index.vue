<script setup>
import { NButton, NDatePicker, NForm, NFormItem, NImage, NInput, NPopconfirm, NSelect, NSwitch, NTabPane, NTabs, NTag, NUpload } from 'naive-ui'
import { computed, defineOptions, h, onActivated, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import { articleTypeMap, articleTypeOptions } from '@/assets/config'
import CommonPage from '@/components/common/CommonPage.vue'

import CrudModal from '@/components/crud/CrudModal.vue'
import CrudTable from '@/components/crud/CrudTable.vue'
import QueryItem from '@/components/crud/QueryItem.vue'
import { useCRUD } from '@/composables'
import { useAuthStore } from '@/store'
import { apiUrl, convertImgUrl, downloadBlob, formatDate, IMG_PLACEHOLDER, parseJson } from '@/utils'
import { sessionEpoch } from '@/utils/session'

// 需要 KeepAlive 必须写 name 属性, 并且和 router 中 name 对应
defineOptions({ name: '文章列表' })

// 文章状态: 和写文章页的「公开 / 私密」以及草稿箱保持一致
const articleStatusMap = {
  1: { name: '公开', tag: 'success' },
  2: { name: '私密', tag: 'warning' },
  3: { name: '草稿', tag: 'default' },
  4: { name: '定时', tag: 'info' },
}

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()

// 后台列表排序: 不传为置顶优先, created / updated 按对应时间倒序
const sortOptions = [
  { label: '最新创建', value: 'created' },
  { label: '最近更新', value: 'updated' },
]

const categoryOptions = ref([])
const tagOptions = ref([])
const seriesOptions = ref([])
// 选项加载失败: 下拉框不能只是空的, 提示里给一个点击重试的入口
const categoryError = ref(false)
const tagError = ref(false)
const seriesError = ref(false)

const $table = ref(null)
// 批量恢复 / 导出在途: 防止确认后又快速点一次, 重复发同一批请求
const restoring = ref(false)
// 批量转私密 / 转草稿在途: 防止连点重复提交同一批
const statusUpdating = ref(false)
// 立即发布在途: 和批量改状态一样防止连点重复提交
const publishingNow = ref(false)
// 批量改分类: 弹窗选目标分类, 0 表示未分类
const categoryModalVisible = ref(false)
const batchCategoryId = ref(null)
const categoryUpdating = ref(false)
const batchCategoryOptions = computed(() => [
  { label: '未分类', value: 0 },
  ...categoryOptions.value,
])
const exporting = ref(false)

const queryItems = ref({
  title: '', // 标题
  type: null, // 类型
  category_id: null, // 分类
  tag_id: null, // 标签
  series: null, // 专栏
  date_from: null, // 创建起始日期, yyyy-MM-dd
  date_to: null, // 创建截止日期, yyyy-MM-dd
  sort: null, // 排序: created / updated, 空为置顶优先
})

const extraParams = ref({
  is_delete: null, // 未删除 | 回收站
  status: null, // null-all, 1-公开, 2-私密, 3-草稿
})

// 回收站里的「删除」是物理删除: 文章和评论都会被清掉, 和普通 tab 的软删除
// 后果完全不同, 确认文案必须说清楚, 否则管理员以为是再进一次回收站
const isRecycleBin = computed(() => !!extraParams.value.is_delete)
const deleteConfirmText = computed(() => isRecycleBin.value
  ? '回收站里的删除是永久删除，文章和评论都会被清掉，不可恢复。确定删除？'
  : '确定删除该文章吗？')

const { deleting, handleDelete } = useCRUD({
  name: '文章',
  doDelete: updateOrDeleteArticles, // 软删除
  refresh: resetPage => $table.value?.refresh(resetPage),
})

const TAB_NAMES = ['all', 'public', 'secret', 'draft', 'scheduled', 'delete']
// 仪表盘的「回收站文章」带着 ?tab=delete 进来, 直接落在回收站
const initialTab = TAB_NAMES.includes(route.query.tab) ? route.query.tab : 'all'
// 受控: NTabs 的 default-value 只在创建时生效, keep-alive 复用实例时
// 从 ?tab=delete 进来数据切到了回收站, 标签栏却还高亮着「全部」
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
  // 留在当前页: 切走再切回同一个筛选条件, 不该把人送回第 1 页
  $table.value?.refresh(false)
})

// 拦截器已经弹过一次错误提示, 这里只维护下拉框自己的失败态
async function loadCategoryOptions() {
  try {
    const res = await api.getCategoryOption()
    categoryOptions.value = res.data
    categoryError.value = false
  }
  catch (err) {
    console.error(err)
    categoryError.value = true
  }
}

async function loadTagOptions() {
  try {
    const res = await api.getTagOption()
    tagOptions.value = res.data
    tagError.value = false
  }
  catch (err) {
    console.error(err)
    tagError.value = true
  }
}

// 专栏下拉: 和分类 / 标签不同, 专栏名就是筛选值本身
async function loadSeriesOptions() {
  try {
    const res = await api.getArticleSeries()
    seriesOptions.value = (res.data ?? []).map(name => ({ label: name, value: name }))
    seriesError.value = false
  }
  catch (err) {
    console.error(err)
    seriesError.value = true
  }
}

const baseColumns = [
  { type: 'selection', width: 20, fixed: 'left' },
  {
    title: '文章封面',
    key: 'img',
    width: 55,
    align: 'center',
    render(row) {
      // 尺寸必须写死: 原来是 height/width 都给 100%, 而父容器高度又来自图片本身,
      // 循环依赖, 实测这一列渲染出来是 0x0, 封面永远看不见。
      // 同项目其他表格(留言/友链/用户)都是写死 40 / 30 的
      return h(NImage, {
        width: 40,
        height: 40,
        // object-fit 要走 NImage 自己的 prop: 写在 imgProps.style 里会被它
        // 追加在后面的 object-fit(默认 fill) 覆盖掉 —— 实测过
        objectFit: 'cover',
        imgProps: {
          alt: row.title,
          style: { 'border-radius': '2px', 'width': '40px', 'height': '40px' },
        },
        src: convertImgUrl(row.img),
        fallbackSrc: IMG_PLACEHOLDER,
        showToolbarTooltip: true,
      })
    },
  },
  {
    title: '文章标题',
    key: 'title',
    width: 120,
    align: 'center',
    ellipsis: { tooltip: true },
  },
  {
    title: '分类',
    key: 'category.name',
    width: 60,
    align: 'center',
    ellipsis: { tooltip: true },
    render(row) {
      // 导入的文章是草稿且不带分类, category 为 null, 不能直接取 name
      return h('div', row.category?.name || '无')
    },
  },
  {
    title: '专栏',
    key: 'series',
    width: 70,
    align: 'center',
    ellipsis: { tooltip: true },
    render(row) {
      return h('div', row.series || '无')
    },
  },
  {
    title: '标签',
    key: 'tags',
    width: 100,
    align: 'center',
    render(row) {
      const tags = row.tags ?? []
      const group = []
      for (let i = 0; i < tags.length; i++) {
        group.push(
          h(NTag, { type: 'info', style: { margin: '2px 3px' } }, { default: () => tags[i].name }),
        )
      }
      return h('div', group.length ? group : '无')
    },
  },
  {
    title: '浏览量',
    key: 'view_count',
    width: 40,
    align: 'center',
    ellipsis: { tooltip: true },
  },
  {
    title: '点赞量',
    key: 'like_count',
    width: 40,
    align: 'center',
    ellipsis: { tooltip: true },
  },
  {
    title: '类型',
    key: 'type',
    width: 50,
    align: 'center',
    render(row) {
      return h(
        NTag,
        { type: articleTypeMap[row.type]?.tag },
        { default: () => articleTypeMap[row.type]?.name },
      )
    },
  },
  {
    // 「全部」标签页里分不出公开/私密/草稿, 原来只能靠切标签页或点进详情判断
    title: '状态',
    key: 'status',
    width: 50,
    align: 'center',
    render(row) {
      const status = articleStatusMap[row.status] ?? { name: '未知', tag: 'default' }
      // 定时文章把到点时间挂在提示里, 列表上看得出还有多久上线
      const title = row.status === 4 && row.publish_at
        ? `定时发布于 ${formatDate(row.publish_at, 'YYYY-MM-DD HH:mm')}`
        : undefined
      return h(NTag, { type: status.tag, size: 'small', title }, { default: () => status.name })
    },
  },
  {
    title: '创建时间',
    key: 'created_at',
    align: 'center',
    width: 80,
    render(row) {
      return h('span', formatDate(row.created_at))
    },
  },
  {
    // 这一列一直显示的是 updated_at, 标题却写成「发布时间」; 拆成创建/更新两列
    title: '更新时间',
    key: 'updated_at',
    align: 'center',
    width: 80,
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
    title: '置顶',
    key: 'is_top',
    width: 50,
    align: 'center',
    fixed: 'left',
    render(row) {
      return h(NSwitch, {
        'size': 'small',
        'rubberBand': false,
        'value': row.is_top,
        'loading': !!row.publishing,
        // 表格里只有一个开关, 读屏要知道它是给哪篇文章用的
        'aria-label': `置顶《${row.title}》`,
        'onUpdateValue': () => handleUpdateTop(row),
      })
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 120,
    align: 'center',
    fixed: 'right',
    render(row) {
      return [
        row.is_delete
          ? h(
              NButton,
              {
                size: 'small',
                type: 'success',
                secondary: true,
                onClick: () => handleRestore(row),
              },
              { default: () => '恢复', icon: () => h('i', { class: 'i-majesticons:eye-line' }) },
            )
          : h(
              NButton,
              {
                size: 'small',
                type: 'primary',
                secondary: true,
                onClick: () => router.push(`/article/write/${row.id}`), // 携带参数前往 写文章 页面
              },
              { default: () => '查看', icon: () => h('i', { class: 'i-majesticons:eye-line' }) },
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
            default: () => h('div', {}, deleteConfirmText.value),
          },
        ),
      ]
    },
  },
]

// 「定时」页签多一列发布时间: 这一页要看的就是各篇什么时候上线,
// 只挂在状态标签的 hover 提示里太隐蔽。其他页签的 publish_at 全是空,
// 加一列全是「—」反而占地方
const columns = computed(() => {
  if (currentTab.value !== 'scheduled') {
    return baseColumns
  }
  const index = baseColumns.findIndex(column => column.key === 'created_at')
  return [
    ...baseColumns.slice(0, index),
    {
      title: '发布时间',
      key: 'publish_at',
      align: 'center',
      width: 110,
      render(row) {
        return h('span', row.publish_at ? formatDate(row.publish_at, 'YYYY-MM-DD HH:mm') : '—')
      },
    },
    ...baseColumns.slice(index),
  ]
})

function updateOrDeleteArticles(ids) {
  // 必须 return, 否则 useCRUD 里 await 到 undefined: 删除成功不提示, 失败也无法捕获
  return extraParams.value.is_delete
    ? api.deleteArticle(ids)
    : api.softDeleteArticle(JSON.parse(ids), true)
}

// 修改文章置顶
async function handleUpdateTop(row) {
  if (!row.id) {
    return
  }
  row.publishing = true
  row.is_top = !row.is_top
  try {
    await api.updateArticleTop(row.id, row.is_top)
    $message?.success(row.is_top ? '已成功置顶' : '已取消置顶')
    // 留在当前页: 只改了一条记录的状态, 不该把用户送回第 1 页
    $table.value?.refresh(false)
  }
  catch (err) {
    // 乐观更新后失败必须回滚, 否则开关显示已开、后端其实没变
    // (菜单/接口/用户三个页面的同类开关都是这么写的)
    row.is_top = !row.is_top
    console.error(err)
  }
  finally {
    row.publishing = false
  }
}

// 从回收站恢复: 相邻的置顶/审核/删除都有提示, 只有这里原来既不 catch 也不提示,
// 失败时是未捕获 rejection, 成功时只能靠列表刷新猜
async function handleRestore(row) {
  if (!row.id) {
    return
  }
  try {
    await api.softDeleteArticle([row.id], false)
    $message?.success('已恢复该文章')
    await $table.value?.refresh(false)
  }
  catch (err) {
    console.error(err)
  }
}

// 回收站批量恢复: 一次删了很多篇时不用逐条点
async function handleBatchRestore(ids = []) {
  const keys = ids?.length ? ids : ($table.value?.selections ?? [])
  if (!keys.length) {
    $message?.info('请选择要恢复的数据')
    return
  }
  if (restoring.value) {
    return
  }
  restoring.value = true
  try {
    await api.softDeleteArticle(keys, false)
    $message?.success(`已恢复 ${keys.length} 篇文章`)
    await $table.value?.refresh(false)
  }
  catch (err) {
    console.error(err)
  }
  finally {
    restoring.value = false
  }
}

// 批量改状态: 一次把多篇设为私密 / 草稿。
// 公开不在批量范围内 —— 发布要校验正文, 只能走编辑器
async function handleBatchStatus(status, ids = []) {
  const keys = ids?.length ? ids : ($table.value?.selections ?? [])
  if (!keys.length) {
    $message?.info('请选择要修改的数据')
    return
  }
  if (statusUpdating.value) {
    return
  }
  statusUpdating.value = true
  try {
    await api.batchUpdateArticleStatus(keys, status)
    $message?.success(status === 3
      ? `已把 ${keys.length} 篇文章转为草稿`
      : `已把 ${keys.length} 篇文章设为私密`)
    await $table.value?.refresh(false)
  }
  catch (err) {
    console.error(err)
  }
  finally {
    statusUpdating.value = false
  }
}

// 立即发布选中的定时文章, 不等预约时间。
// 后端只对定时状态生效, 实际发布了几篇以返回值为准: 选中项里混了草稿 /
// 已发布文章时按「跳过」提示, 不能按选中数量报成功
async function handlePublishNow(ids = []) {
  const keys = ids?.length ? ids : ($table.value?.selections ?? [])
  if (!keys.length) {
    $message?.info('请选择要发布的文章')
    return
  }
  if (publishingNow.value) {
    return
  }
  publishingNow.value = true
  try {
    const res = await api.publishArticlesNow(keys)
    const published = res?.data?.published ?? 0
    const skipped = res?.data?.skipped ?? (keys.length - published)
    if (published && skipped) {
      $message?.warning(`已发布 ${published} 篇，跳过 ${skipped} 篇非定时文章`)
    }
    else if (published) {
      $message?.success(`已发布 ${published} 篇文章`)
    }
    else {
      $message?.info('选中的文章都不是定时状态，没有发布')
    }
    await $table.value?.refresh(false)
  }
  catch (err) {
    console.error(err)
  }
  finally {
    publishingNow.value = false
  }
}

function openBatchCategory() {
  if (!$table.value?.selections.length) {
    $message?.info('请选择要修改的数据')
    return
  }
  batchCategoryId.value = null
  categoryModalVisible.value = true
}

async function handleBatchCategory() {
  const keys = $table.value?.selections ?? []
  if (!keys.length) {
    $message?.info('请选择要修改的数据')
    return
  }
  if (batchCategoryId.value === null) {
    $message?.info('请选择目标分类')
    return
  }
  if (categoryUpdating.value) {
    return
  }
  categoryUpdating.value = true
  try {
    await api.batchUpdateArticleCategory(keys, batchCategoryId.value)
    const target = batchCategoryOptions.value.find(e => e.value === batchCategoryId.value)?.label ?? '未分类'
    $message?.success(`已把 ${keys.length} 篇文章移到「${target}」`)
    categoryModalVisible.value = false
    await $table.value?.refresh(false)
  }
  catch (err) {
    console.error(err)
  }
  finally {
    categoryUpdating.value = false
  }
}

// 导出文章: 后端把选中的文章打成一个 zip, 避免一次触发几十个下载被浏览器拦截
async function exportArticles(ids) {
  if (!ids?.length) {
    $message?.info('请选择要导出的数据')
    return
  }
  if (exporting.value) {
    return
  }
  exporting.value = true
  // 和 axios 拦截器一样记下请求属于哪个会话: 旧账号的 1210 晚回来不能
  // 把已经重新登录的新会话踢下线
  const epoch = sessionEpoch.value
  try {
    // zip 是二进制响应, 不能走 axios 拦截器(它按 JSON 解析业务码), 这里直接用 fetch
    const resp = await fetch(apiUrl('/article/export'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ids),
    })
    // 后端业务错误也是 HTTP 200 + JSON(比如登录过期、选中的文章已被删光),
    // 只看 resp.ok 会把报错内容存成假的 zip, 用户点开才发现坏了
    const contentType = resp.headers.get('Content-Type') ?? ''
    if (!resp.ok || !contentType.includes('application/zip')) {
      const body = await resp.json().catch(() => null)
      // 导出走原生 fetch, 绕过了 http 拦截器: 登录过期这类业务码要在这里补上强制下线
      if (epoch === sessionEpoch.value
        && [1201, 1202, 1203, 1204, 1207, 1209, 1210].includes(body?.code)) {
        authStore.forceOffline()
      }
      throw new Error(body?.message || `导出失败 (${resp.status})`)
    }
    const disposition = resp.headers.get('Content-Disposition') ?? ''
    const fileName = disposition.match(/filename="?([^";]+)"?/)?.[1] || 'articles.zip'
    downloadBlob(await resp.blob(), fileName)
    // 选中的文章可能已经被别人删了: 用后端给的实际篇数, 别按选中数报成功
    const exported = Number(resp.headers.get('X-Exported-Count')) || ids.length
    if (exported < ids.length) {
      $message?.warning(`已导出 ${exported} 篇文章，${ids.length - exported} 篇已不存在`)
    }
    else {
      $message?.success(`已导出 ${exported} 篇文章`)
    }
  }
  catch (err) {
    console.error(err)
    $message?.error(err?.message || '导出失败, 请稍后重试')
  }
  finally {
    exporting.value = false
  }
}

// 切换标签页: [全部, 公开, 私密, 草稿箱, 回收站]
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

// 和后端 maxImportSize / maxWordPressSize 一致
const MAX_MARKDOWN_MB = 5
const MAX_WXR_MB = 20
const IMPORT_TOO_LARGE_TEXT = `文件太大：Markdown 最大 ${MAX_MARKDOWN_MB}MB，WordPress 导出最大 ${MAX_WXR_MB}MB`

// 文件上传前检查类型和大小
function beforeUpload(data) {
  // 后端同时接受 .md / .markdown / WordPress 导出的 .xml
  const name = data.file.name.toLowerCase()
  if (!name.endsWith('.md') && !name.endsWith('.markdown') && !name.endsWith('.xml')) {
    $message.error('只能上传 .md / .markdown / WordPress 导出的 .xml 文件')
    return false
  }
  const limitMB = name.endsWith('.xml') ? MAX_WXR_MB : MAX_MARKDOWN_MB
  if ((data.file.file?.size ?? 0) > limitMB * 1024 * 1024) {
    $message.error(IMPORT_TOO_LARGE_TEXT)
    return false
  }
  return true
}

// 文件上传后的操作
function afterUpload({ event }) {
  // 网关拦截或鉴权失败时响应不是 JSON, 不能直接 JSON.parse
  const res = parseJson(event?.target?.response)
  if (res?.code === 0) {
    $table.value?.handleSearch()
    // WordPress 导出会返回 { imported, skipped, failed }, 单篇 Markdown 返回文章对象
    const data = res.data ?? {}
    if (typeof data.imported === 'number') {
      $message.success(`导入 ${data.imported} 篇，跳过 ${data.skipped} 篇${data.failed ? `，失败 ${data.failed} 篇` : ''}`)
    }
    else {
      $message.success('文章导入成功！')
    }
  }
  else {
    $message.error(res?.message || '文章导入失败！')
  }
}

// NUpload 对非 2xx / 网络错误只触发 error, 不触发 finish:
// 原来没绑这个事件, 导入超时、413、502 都是静默失败, 文件直接丢了
function afterUploadError({ event }) {
  const status = event?.target?.status
  if (status === 413) {
    // Nginx 挡下的超大文件, 响应是 HTML
    $message.error(IMPORT_TOO_LARGE_TEXT)
    return
  }
  const res = parseJson(event?.target?.response)
  $message.error(res?.message || '文章导入失败，请稍后重试')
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
            @update:value="$table?.handleSearch()"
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
  </CommonPage>
</template>
