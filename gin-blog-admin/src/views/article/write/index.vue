<script setup>
import { EditorView } from '@codemirror/view'
import { config, MdEditor } from 'md-editor-v3'
import { NAlert, NButton, NDatePicker, NDrawer, NDrawerContent, NDynamicTags, NForm, NFormItem, NInput, NInputNumber, NPopconfirm, NRadio, NRadioGroup, NSelect, NSpace, NSwitch, NTabPane, NTabs, NTag } from 'naive-ui'
import { computed, h, nextTick, onActivated, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'

import { articleTypeOptions } from '@/assets/config'
import UploadOne from '@/components//UploadOne.vue'
import CommonPage from '@/components/common/CommonPage.vue'

import CrudModal from '@/components/crud/CrudModal.vue'
import { useUnsavedGuard } from '@/composables/useUnsavedGuard'
import { useTagStore, useThemeStore } from '@/store'
import { formatDate } from '@/utils'
import { uploadEditorImages } from '@/utils/editor-upload'
import { latestOnly } from '@/utils/latest'
import { FIELD_LIMITS } from '@/utils/limits'
import { diffLines } from '@/utils/line-diff'
import { clearArticleDraft, readArticleDraft, useArticleDraft } from './useArticleDraft'
import 'md-editor-v3/lib/style.css'

defineOptions({ name: '发布文章' })

// 编辑器自带浅/深两套样式, 不传 theme 时深色后台里也是一整块白底
const themeStore = useThemeStore()
const route = useRoute()
const router = useRouter()
const tagStore = useTagStore()

// 正文编辑区是 contenteditable 的 textbox, md-editor 默认不给名称,
// 读屏停在正文上只念「编辑框」; 通过它的扩展钩子补一个
function codeMirrorExtensions(extensions) {
  return [
    ...extensions,
    EditorView.contentAttributes.of({ 'aria-label': '文章内容' }),
  ]
}

config({ codeMirrorExtensions })

const categoryOptions = ref([]) // 分类选项
const tagOptions = ref([]) // 标签选项
// 选项加载失败: 发布弹窗里给「点击重试」, 否则用户看不到已有分类/标签
const categoryError = ref(false)
const tagError = ref(false)
let backTagOptions = [] // 备份标签选项

// 解决同时查看多篇文章, 切换标签不刷新的问题
// watch 的必须是 getter 而不是 route 本身: useRoute() 返回的是响应式对象的浅代理,
// 直接传进 watch 会报 "Invalid watch source" 并且完全不触发
// 页面在 KeepAlive 里, watcher 离开后仍然存活: 不判断当前路由的话,
// 之后每次切到别的页面都会重挂载目标页 (白闪一下、重新请求、筛选和分页被重置)
const myRouteName = route.name
watch(() => route.fullPath, () => {
  if (route.name !== myRouteName) {
    return
  }
  tagStore.reloadTag()
})

// 页面在 KeepAlive 里: keep-alive 组件首次显示时 onMounted 和 onActivated 都会触发,
// 两处都调 fetchData 会把同一篇详情请求两遍, 晚回来的那份还会覆盖刚输入的内容
let activatedOnce = false
onMounted(async () => {
  fetchData()
})

onActivated(async () => {
  if (activatedOnce) {
    fetchData()
  }
  activatedOnce = true
})

async function loadCategoryOptions() {
  try {
    const resp = await api.getCategoryOption()
    categoryOptions.value = resp.data.map(e => ({ value: e.label, label: e.label }))
    categoryError.value = false
  }
  catch (err) {
    console.error(err)
    categoryError.value = true
  }
}

async function loadTagOptions() {
  try {
    const resp = await api.getTagOption()
    tagOptions.value = resp.data.map(e => ({ value: e.label, label: e.label }))
    backTagOptions = tagOptions.value
    tagError.value = false
  }
  catch (err) {
    console.error(err)
    tagError.value = true
  }
}

async function fetchData() {
  getArticleInfo()
  // 拦截器已经弹过错误提示, 这里只维护下拉框自己的失败态
  loadCategoryOptions()
  loadTagOptions()
  await nextTick()
}

const formRef = ref(null)
const formModel = ref({
  title: '',
  status: 1, // 发布形式: 默认公开
  is_top: false, // 默认不置顶
  type: 1, // 默认原创
  tag_names: [],
  category_name: '',
  series: '', // 专栏名称, 留空表示不属于专栏
  series_order: 0, // 同专栏内的阅读顺序
})
const btnLoading = ref(false)
const modalVisible = ref(false)
// 发布弹窗里选中的发布形式: 草稿的 status=3 不在「公开 / 私密」两个选项里,
// 原来单选框直接绑 formModel.status, 打开时一个都不选中, 不点就保存会继续按草稿存
const publishStatus = ref(1)
// 定时发布时间(毫秒时间戳, NDatePicker 的口径); 只在发布形式为 4 时使用
const publishAt = ref(null)
const newTag = ref(null) // 新增标签

// 监听已选标签, 实时更新可选择的标签
watch(() => formModel.value.tag_names, (newVal) => {
  tagOptions.value = backTagOptions.filter(e => !newVal.includes(e.label))
}, { deep: true })

// 未保存提醒: 记下最近一次加载 / 保存时的表单, 和当前表单不一致就算有改动。
// 以前关掉浏览器标签、点别的菜单或关掉顶部页签, 写了一半的文章直接没了
// (页面被 KeepAlive 缓存, 但重新激活时会按路由重新加载表单)
const savedSnapshot = ref('')
function formSnapshot(form = formModel.value) {
  return JSON.stringify({
    title: form.title ?? '',
    content: form.content ?? '',
    desc: form.desc ?? '',
    img: form.img ?? '',
    type: form.type,
    status: form.status,
    publish_at: form.publish_at ?? null,
    is_top: !!form.is_top,
    original_url: form.original_url ?? '',
    series: form.series ?? '',
    series_order: form.series_order ?? 0,
    category_name: form.category_name ?? '',
    tag_names: form.tag_names ?? [],
  })
}
// 保存成功后以「实际发出去的那份表单」为基准: 请求在途时用户还能继续输入,
// 读实时表单会把没保存的新内容也记成已保存, 之后再离开就不再提醒
function markSaved(form = formModel.value) {
  savedSnapshot.value = formSnapshot(form)
}
const isDirty = computed(() => savedSnapshot.value !== '' && formSnapshot() !== savedSnapshot.value)

const { confirmLeave } = useUnsavedGuard(isDirty)

// 编辑已有文章时, 拉详情失败不能留一个空编辑器: 看着像正文被清空, 点保存还会变成新建
const loadError = ref(false)
// 详情还没回来: 这期间不能编辑、不能保存, 否则点「保存草稿」会因为还没有 id
// 新建一篇重复草稿, 刚输入的内容也会被晚到的详情覆盖
const loadingArticle = ref(false)
const latestArticle = latestOnly()

// 编辑中自动把表单落到 localStorage, 浏览器崩了 / 刷新了还能找回来
const { flushDraft } = useArticleDraft({ formModel, isDirty, loading: loadingArticle })
defineExpose({ confirmLeave, flushDraft })

// 根据路由中的 id 参数获取文章信息
async function getArticleInfo() {
  const id = route.params.id // 路由中获取参数
  const isLatest = latestArticle()

  // 没有 id, 表示是新增文章
  // 必须带上 tag_names 和 category_name, 否则 watch tag_names 的回调会拿到 undefined
  if (!id) {
    loadError.value = false
    loadingArticle.value = false
    formModel.value = { status: 1, is_top: false, title: '', type: 1, tag_names: [], category_name: '', series: '', series_order: 0 }
    markSaved()
    offerNewArticleDraft()
    return
  }

  // 存在 id, 表示是编辑文章
  loadError.value = false
  loadingArticle.value = true
  window.$loadingBar?.start()
  try {
    const resp = await api.getArticleById(id)
    // 只认最后一次请求: 上一次的详情晚回来不能覆盖当前文章和刚输入的内容
    if (!isLatest()) {
      return
    }
    const { category, tags } = resp.data
    formModel.value = resp.data
    // 导入生成的草稿没有分类和标签, category 为 null
    formModel.value.tag_names = tags?.map(e => e.name) ?? []
    formModel.value.category_name = category?.name ?? ''
    loadError.value = false
    markSaved()
    offerExistingDraft(resp.data)
    window.$loadingBar?.finish()
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    console.error(err)
    window.$loadingBar?.error()
    loadError.value = true
  }
  finally {
    if (isLatest()) {
      loadingArticle.value = false
    }
  }
}

// 本地草稿: 和当前表单完全一样就没必要恢复, 直接清掉
function draftLooksSame(draft) {
  return formSnapshot({ ...formModel.value, ...draft.form }) === formSnapshot()
}

function offerLocalDraft(draft) {
  if (!draft) {
    return
  }
  if (draftLooksSame(draft)) {
    clearArticleDraft(formModel.value.id)
    return
  }
  window.$dialog?.warning?.({
    title: '发现未保存的本地草稿',
    content: `保存于 ${formatDate(draft.savedAt, 'YYYY-MM-DD HH:mm')}，可能是上次编辑时浏览器刷新或意外关闭留下的。要恢复吗？`,
    positiveText: '恢复',
    negativeText: '丢弃',
    onPositiveClick: () => {
      // 恢复的仍是「未保存」的内容: 基准不动, 离开时照常提醒
      Object.assign(formModel.value, draft.form)
      $message?.success('已恢复本地草稿')
    },
    onNegativeClick: () => {
      clearArticleDraft(formModel.value.id)
    },
  })
}

// 新文章: 只有存过实质内容才问, 空表单的残留不打扰
function offerNewArticleDraft() {
  const draft = readArticleDraft()
  if (!draft) {
    return
  }
  const merged = { ...formModel.value, ...draft.form }
  if (!merged.title?.trim() && !merged.content?.trim()) {
    clearArticleDraft()
    return
  }
  offerLocalDraft(draft)
}

// 编辑已有文章: 服务端比本地草稿还新时, 说明草稿已经过时, 直接清掉
function offerExistingDraft(article) {
  const draft = readArticleDraft(article?.id)
  if (!draft) {
    return
  }
  const serverTime = article?.updated_at ? new Date(article.updated_at).getTime() : 0
  if (serverTime && draft.savedAt <= serverTime) {
    clearArticleDraft(article.id)
    return
  }
  offerLocalDraft(draft)
}

// 保存草稿: 不需要分类和标签, 也不校验发布表单
async function handleDraft() {
  // 详情还没回来时 formModel 里没有 id, 保存会新建一篇重复草稿
  if (btnLoading.value || loadingArticle.value) {
    return
  }
  const title = formModel.value.title?.trim() ?? ''
  // 占位标题只放进本次请求, 不提前改表单: 请求失败时标题会莫名变成
  // 「无标题草稿」, 用户再点「发布文章」就按这个占位标题发布出去
  // 存草稿同时清掉定时时间: 已定时的文章改存草稿后不能到点又自己上线
  const payload = { ...formModel.value, status: 3, publish_at: null, title: title || '无标题草稿' }
  // 请求在途时还能继续编辑, 基准要在发请求前取: 成功后读实时表单会把
  // 没发出去的新内容也记成已保存。status=3 只进请求体不回写表单,
  // 基准按保存后界面上的样子算, 否则一存草稿就一直提示有改动
  const snapshot = formSnapshot({ ...formModel.value, title: payload.title })
  // 请求在途时用户可能已经离开编辑器: 记下发起时的地址, 晚到的响应不能再
  // 把他拽回编辑页, 也不能删掉他现在所在页面的标签
  const pathAtSave = route.path
  const wasNewArticle = !route.params.id

  btnLoading.value = true
  try {
    // 草稿状态只在请求体里覆盖, 不改表单: 之后再点「发布文章」仍然按公开/私密发
    const resp = await api.saveOrUpdateArticle(payload)
    $message.success('草稿已保存')

    // 保存成功后才把占位标题写回表单, 和库里保持一致。
    // 请求在途时用户输入的标题优先: 不能拿这次请求的占位标题覆盖掉,
    // 否则用户会以为保存的是刚输入的标题, 实际被改回「无标题草稿」
    if (!title && !formModel.value.title?.trim()) {
      formModel.value.title = '无标题草稿'
    }

    const savedId = resp.data?.id || formModel.value.id
    if (savedId) {
      formModel.value.id = savedId
    }
    savedSnapshot.value = snapshot
    // 已经写进库里, 本地草稿不再需要; 新建那次的 new 键也要清掉
    clearArticleDraft()
    clearArticleDraft(savedId)
    // 新建的草稿要换成编辑地址, 否则下一次保存又会新建一篇。
    // 只在用户还停在这个编辑器时跳转/删旧标签
    if (wasNewArticle && savedId && route.path === pathAtSave) {
      await router.replace(`/article/write/${savedId}`)
      tagStore.removeTag(pathAtSave)
    }
  }
  catch (err) {
    console.error(err)
  }
  finally {
    btnLoading.value = false
  }
}

// 历史版本: 每次保存都会留一个标题+正文快照, 误覆盖时能找回
const revisionVisible = ref(false)
const revisionLoading = ref(false)
const revisions = ref([])
const selectedRevision = ref(null)
const restoring = ref(false)
// 列表加载失败不能显示成「还没有历史版本」, 要能重试
const revisionError = ref(false)
// 列表和版本内容各用一个序号: 打开抽屉和快速点不同版本都可能并发,
// 慢回来的旧响应不能覆盖新选择, 否则「回滚」会作用在别的版本上
const latestRevisionList = latestOnly()
const latestRevisionItem = latestOnly()

// 抽屉里两种看法: 只看该版本的正文, 或和编辑器里的当前正文逐行对比。
// 对比方向是「该版本 -> 当前」: 绿色 + 是当前新增的, 红色 - 是该版本里
// 有、后来被删掉的。
const revisionView = ref('content')
const revisionDiff = computed(() => {
  if (!selectedRevision.value) {
    return []
  }
  return diffLines(selectedRevision.value.content ?? '', formModel.value.content ?? '')
})

function diffSign(type) {
  return type === 'add' ? '+' : type === 'del' ? '-' : ' '
}

function diffClass(type) {
  if (type === 'add') {
    return 'bg-green-50 dark:bg-green-900/20'
  }
  if (type === 'del') {
    return 'bg-red-50 dark:bg-red-900/20'
  }
  return ''
}

async function openRevisions() {
  if (!formModel.value.id) {
    return
  }
  const isLatest = latestRevisionList()
  revisionVisible.value = true
  revisionView.value = 'content'
  revisionLoading.value = true
  revisions.value = []
  selectedRevision.value = null
  try {
    const resp = await api.getArticleRevisions(formModel.value.id)
    if (!isLatest()) {
      return
    }
    revisionError.value = false
    revisions.value = resp.data ?? []
    if (revisions.value.length) {
      await selectRevision(revisions.value[0])
    }
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    console.error(err)
    revisionError.value = true
  }
  finally {
    if (isLatest()) {
      revisionLoading.value = false
    }
  }
}

async function selectRevision(item) {
  const isLatest = latestRevisionItem()
  try {
    const resp = await api.getArticleRevision(item.id)
    if (!isLatest()) {
      return
    }
    selectedRevision.value = resp.data
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    console.error(err)
    // 失败要清掉上一次的选择: 否则「回滚到此版本」还指着旧版本。
    // 失败提示由请求拦截器统一弹出, 这里不再叠加一条
    selectedRevision.value = null
  }
}

function handleRestore() {
  if (!selectedRevision.value || restoring.value) {
    return
  }
  // 回滚直接用服务端版本覆盖表单, 未保存的修改不会进历史; 说清楚再覆盖
  if (isDirty.value) {
    window.$dialog.warning({
      title: '有未保存的修改',
      content: '回滚会用历史版本覆盖编辑器里的内容，未保存的修改会丢失，且不会留在历史里。',
      positiveText: '仍然回滚',
      negativeText: '取消',
      onPositiveClick: doRestoreRevision,
    })
    return
  }
  doRestoreRevision()
}

async function doRestoreRevision() {
  if (!selectedRevision.value || restoring.value) {
    return
  }
  restoring.value = true
  try {
    await api.restoreArticleRevision(selectedRevision.value.id)
    $message.success('已恢复到该版本')
    revisionVisible.value = false
    await getArticleInfo()
  }
  catch (err) {
    console.error(err)
  }
  finally {
    restoring.value = false
  }
}

// 发布文章
function handlePublish() {
  if (loadingArticle.value) {
    return
  }
  if (!formModel.value.title || !formModel.value.title?.trim()) {
    formModel.value.title = formModel.value.title?.trim()
    $message.info('请输入标题')
    return
  }
  // 发布必须有正文 (草稿可以留空): 先在前端拦下, 不用等后端返回校验错误
  if (!formModel.value.content || !formModel.value.content.trim()) {
    $message.info('请输入正文')
    return
  }
  // 草稿(3)打开发布弹窗时默认公开, 用户仍可改成私密 / 定时;
  // 已定时的文章打开时保持定时和原来的时间点
  publishStatus.value = [1, 2, 4].includes(formModel.value.status) ? formModel.value.status : 1
  publishAt.value = formModel.value.publish_at ? new Date(formModel.value.publish_at).getTime() : null
  modalVisible.value = true
}

// 保存
async function handleSave() {
  if (loadingArticle.value) {
    return
  }
  // 表单校验是异步的: 连点「确定」/ 回车时两个回调都能进来, 会新建两篇重复文章。
  // 在 await 之前同步占位, 第二次直接忽略
  if (btnLoading.value) {
    return
  }
  const form = formRef.value
  if (!form) {
    return
  }
  btnLoading.value = true
  form.validate(async (err) => {
    if (err) {
      btnLoading.value = false
      return
    }
    // 发布形式只在确认发布时写回: 草稿的 status=3 不进表单, 改成用户选的公开 / 私密 / 定时
    formModel.value.status = publishStatus.value
    if (formModel.value.status === 4) {
      const when = publishAt.value ? new Date(publishAt.value) : null
      if (!when) {
        btnLoading.value = false
        $message.info('请选择定时发布时间')
        return
      }
      if (when.getTime() <= Date.now()) {
        btnLoading.value = false
        $message.info('定时发布时间必须晚于当前时间')
        return
      }
      formModel.value.publish_at = when.toISOString()
    }
    else {
      // 公开 / 私密不再携带时间, 否则后端会按旧的排期把它当成定时文章
      formModel.value.publish_at = null
    }
    // 请求在途时编辑框仍可输入, 基准取发出去的那一份
    const payload = { ...formModel.value }
    const snapshot = formSnapshot(payload)
    // 请求在途时用户可能已经离开编辑器 (后退 / 快捷键): 关标签要用发起时的
    // 地址, 读响应回来时的 route.path 会把用户当前页面的标签关掉并把人弹走
    const pathAtSave = route.path
    // $message.loading('正在保存...')
    try {
      const resp = await api.saveOrUpdateArticle(payload)
      // 新文章也要记下 id: 否则关闭标签页失败留在编辑器里时, 再点发布会新建第二篇
      const savedId = resp.data?.id || formModel.value.id
      if (savedId) {
        formModel.value.id = savedId
      }
      modalVisible.value = false
      savedSnapshot.value = snapshot
      clearArticleDraft()
      clearArticleDraft(savedId)
      $message.success('操作成功!')
      // 关闭当前标签, 并跳转回文章列表。已经离开编辑器时不再动标签栏
      if (route.path === pathAtSave) {
        tagStore.removeTag(pathAtSave)
      }
    }
    catch (err) {
      console.error(err)
    }
    finally {
      btnLoading.value = false
    }
  })
}

const rules = {
  category_name: {
    required: true,
    message: '请选择文章分类',
    trigger: ['blur', 'change'],
  },
  tag_names: {
    required: true,
    message: '请选择文章标签',
  },
}

// 编辑器里选图/粘贴图片: 上传到本站, 回调返回可插入 Markdown 的地址
// 图片上传和「关于我」共用一份
const handleUploadImg = uploadEditorImages

// 渲染标签
function renderTag(tag, index) {
  return h(
    NTag,
    {
      type: 'info',
      disabled: index > 3,
      closable: true,
      onClose: () => formModel.value.tag_names.splice(index, 1),
    },
    { default: () => tag },
  )
}
</script>

<template>
  <CommonPage :show-header="false" title="写文章">
    <NAlert v-if="loadError" type="error" class="mb-4" title="文章没加载出来">
      <div class="flex items-center justify-between gap-4">
        <span>现在编辑器是空的，先别保存，否则可能变成一篇新文章。请重试。</span>
        <NButton size="small" @click="getArticleInfo">
          重新加载
        </NButton>
      </div>
    </NAlert>
    <!-- 详情没回来前不渲染编辑器: 空白表单里输入的内容会被晚到的详情覆盖 -->
    <div v-else-if="loadingArticle" class="text-muted py-16 text-center" role="status">
      文章加载中…
    </div>
    <template v-else>
      <div class="mb-4 flex items-center space-x-2">
        <NInput
          v-model:value="formModel.title"
          type="text"
          :maxlength="FIELD_LIMITS.articleTitle"
          class="mr-5 flex-1 py-1 text-lg color-primary font-bold"
          placeholder="输入文章标题..."
        />
        <NButton v-if="formModel.id" ghost @click="openRevisions">
          <template #icon>
            <span class="i-mdi:history" />
          </template>
          历史版本
        </NButton>
        <NButton secondary :loading="btnLoading" @click="handleDraft">
          <template #icon>
            <span v-if="!btnLoading" class="i-line-md:uploading-loop" />
          </template>
          保存草稿
        </NButton>
        <NButton type="primary" :loading="btnLoading" @click="handlePublish">
          <template #icon>
            <span v-if="!btnLoading" class="i-line-md:confirm-circle" />
          </template>
          发布文章
        </NButton>
      </div>

      <MdEditor
        v-model="formModel.content"
        :on-upload-img="handleUploadImg"
        :theme="themeStore.darkMode ? 'dark' : 'light'"
        style="height: calc(100vh - 245px)"
      />

      <CrudModal
        v-model:visible="modalVisible"
        title="发布文章"
        :loading="btnLoading"
        show-footer
        @save="handleSave"
      >
        <NForm
          ref="formRef"
          label-placement="left"
          label-align="left"
          :label-width="100"
          :model="formModel"
          :rules="rules"
        >
          <NFormItem label="文章分类" path="category_name">
            <NSelect
              v-model:value="formModel.category_name"
              style="width: 50%"
              clearable filterable tag
              :placeholder="categoryError ? '分类加载失败，点击重试' : '关键字搜索，enter 添加'"
              :options="categoryOptions"
              @focus="categoryError && loadCategoryOptions()"
            />
          </NFormItem>
          <NFormItem label="文章标签" path="tag_names">
            <NDynamicTags
              v-model:value="formModel.tag_names"
              :render-tag="renderTag"
              :max="3"
            >
              <template #input="{ submit, deactivate }">
                <NSelect
                  v-model:value="newTag"
                  size="small" filterable tag clearable
                  :options="tagOptions"
                  :placeholder="tagError ? '标签加载失败，点击重试' : '标签名称'"
                  @focus="tagError && loadTagOptions()"
                  @update:value="{
                    submit($event);
                    newTag = null;
                  }"
                  @blur="deactivate"
                >
                  <template #action>
                    输入标签名搜索，enter 添加自定义标签
                  </template>
                </NSelect>
              </template>
            </NDynamicTags>
          </NFormItem>
          <NFormItem label="文章类型" path="type">
            <NSelect
              v-model:value="formModel.type"
              style="width: 50%"
              placeholder="请选择文章分类"
              :options="articleTypeOptions"
            />
          </NFormItem>
          <!-- <n-form-item label="文章描述" path="desc">
          <n-input
            v-model:value="formModel.desc"
            placeholder="请输入文章描述"
            type="textarea"
            :autosize="{ minRows: 3, maxRows: 5 }"
          />
        </n-form-item> -->
          <NFormItem
            v-if="(formModel.type === 2 || formModel.type === 3)"
            label="原文地址" path="original_url"
          >
            <NInput
              v-model:value="formModel.original_url"
              type="text"
              placeholder="请填写原文连接"
            />
          </NFormItem>
          <!-- 专栏: 同名文章在前台会按序号串成系列目录 -->
          <NFormItem label="专栏" path="series">
            <NInput
              v-model:value="formModel.series"
              type="text"
              maxlength="50"
              show-count
              placeholder="留空表示不属于专栏，同名文章会聚在一起"
            />
          </NFormItem>
          <NFormItem label="专栏序号" path="series_order">
            <NInputNumber
              v-model:value="formModel.series_order"
              :min="0"
              placeholder="同专栏内按序号从小到大排列"
            />
          </NFormItem>
          <NFormItem label="文章缩略图" path="img">
            <UploadOne
              v-model:preview="formModel.img"
              :width="220"
              alt="文章封面"
            />
          </NFormItem>
          <NFormItem label="置顶" path="is_top">
            <NSwitch v-model:value="formModel.is_top" />
          </NFormItem>
          <NFormItem label="发布形式" path="status">
            <NRadioGroup v-model:value="publishStatus" name="radiogroup">
              <NSpace>
                <NRadio :value="1">
                  公开
                </NRadio>
                <NRadio :value="2">
                  私密
                </NRadio>
                <NRadio :value="4">
                  定时发布
                </NRadio>
              </NSpace>
            </NRadioGroup>
          </NFormItem>
          <NFormItem v-if="publishStatus === 4" label="发布时间">
            <NDatePicker
              v-model:value="publishAt"
              type="datetime"
              clearable
              placeholder="选择发布的时间"
            />
          </NFormItem>
        </NForm>
      </CrudModal>

      <NDrawer v-model:show="revisionVisible" :width="480">
        <NDrawerContent title="历史版本" closable>
          <div v-if="revisionLoading" class="py-6 text-center text-gray-500">
            加载中...
          </div>
          <div v-else-if="revisionError" class="py-6 text-center text-gray-500">
            历史版本加载失败
            <div class="mt-3">
              <NButton size="small" @click="openRevisions">
                重新加载
              </NButton>
            </div>
          </div>
          <div v-else-if="!revisions.length" class="py-6 text-center text-gray-500">
            还没有历史版本，保存一次后就会出现
          </div>
          <div v-else class="h-full flex flex-col gap-3">
            <div class="flex-1 overflow-auto space-y-1">
              <button
                v-for="item in revisions"
                :key="item.id"
                type="button"
                class="w-full flex items-center justify-between gap-3 border-0 rounded bg-transparent px-3 py-2 text-left hover:bg-gray-100 dark:hover:bg-gray-700"
                :class="selectedRevision?.id === item.id ? 'bg-gray-100 dark:bg-gray-700' : ''"
                @click="selectRevision(item)"
              >
                <span class="truncate">{{ item.title }}</span>
                <span class="shrink-0 text-xs text-gray-500">{{ formatDate(item.created_at, 'YYYY-MM-DD HH:mm') }}</span>
              </button>
            </div>
            <div v-if="selectedRevision" class="border-t border-gray-200 pt-3 dark:border-gray-700">
              <NTabs v-model:value="revisionView" type="segment" size="small">
                <NTabPane name="content" tab="版本内容">
                  <pre class="mb-3 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-gray-50 p-3 text-sm dark:bg-gray-800">{{ selectedRevision.content }}</pre>
                </NTabPane>
                <NTabPane name="diff" tab="与当前对比">
                  <p class="mb-2 text-xs text-gray-500">
                    绿色 + 是当前新增的，红色 - 是该版本里被删掉的
                  </p>
                  <div class="mb-3 max-h-60 overflow-auto rounded bg-gray-50 py-2 text-sm font-mono dark:bg-gray-800">
                    <div v-if="!revisionDiff.length" class="px-3 text-gray-500">
                      内容与当前一致
                    </div>
                    <div
                      v-for="(line, index) in revisionDiff"
                      :key="index"
                      class="flex gap-2 px-3 leading-6"
                      :class="diffClass(line.type)"
                    >
                      <span class="w-3 shrink-0 select-none text-center">{{ diffSign(line.type) }}</span>
                      <span class="whitespace-pre-wrap break-all">{{ line.text || ' ' }}</span>
                    </div>
                  </div>
                </NTabPane>
              </NTabs>
              <NPopconfirm @positive-click="handleRestore">
                <template #trigger>
                  <NButton type="warning" :loading="restoring">
                    回滚到此版本
                  </NButton>
                </template>
                回滚会用该版本覆盖编辑器内容；未保存的修改会丢失，已保存的内容仍留在历史里。确定吗？
              </NPopconfirm>
            </div>
          </div>
        </NDrawerContent>
      </NDrawer>
    </template>
  </CommonPage>
</template>

<style lang="scss" scoped>
.md-preview {
  ul,
  ol {
    list-style: revert;
  }
}
</style>
