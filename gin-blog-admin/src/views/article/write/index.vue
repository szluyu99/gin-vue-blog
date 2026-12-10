<script setup>
import { EditorView } from '@codemirror/view'
import { config, MdEditor } from 'md-editor-v3'
import { NAlert, NButton, NDatePicker, NDynamicTags, NForm, NFormItem, NInput, NInputNumber, NRadio, NRadioGroup, NSelect, NSpace, NSwitch, NTag } from 'naive-ui'
import { computed, h, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import api from '@/api'
import { articleTypeOptions } from '@/assets/config'
import UploadOne from '@/components//UploadOne.vue'
import CommonPage from '@/components/common/CommonPage.vue'

import CrudModal from '@/components/crud/CrudModal.vue'
import { useUnsavedGuard } from '@/composables/useUnsavedGuard'
import { useTagStore, useThemeStore } from '@/store'
import { convertImgUrl, IMG_PLACEHOLDER } from '@/utils'
import { uploadEditorImages } from '@/utils/editor-upload'
import { FIELD_LIMITS } from '@/utils/limits'
import RevisionDrawer from './RevisionDrawer.vue'
import { useArticleDraft } from './useArticleDraft'
import { useArticleLoader } from './useArticleLoader'
import { useArticleOptions } from './useArticleOptions'
import { useArticleRevisions } from './useArticleRevisions'
import { useArticleSave } from './useArticleSave'
import 'md-editor-v3/lib/style.css'

defineOptions({ name: '发布文章' })

// 编辑器自带浅/深两套样式, 不传 theme 时深色后台里也是一整块白底
const themeStore = useThemeStore()
const route = useRoute()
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

const { categoryOptions, tagOptions, categoryError, tagError, loadCategoryOptions, loadTagOptions } = useArticleOptions(formModel)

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
function setSavedSnapshot(snapshot) {
  savedSnapshot.value = snapshot
}
const isDirty = computed(() => savedSnapshot.value !== '' && formSnapshot() !== savedSnapshot.value)

const { confirmLeave } = useUnsavedGuard(isDirty)

const { loadError, loadingArticle, fetchData, getArticleInfo } = useArticleLoader({
  formModel,
  formSnapshot,
  markSaved,
  loadCategoryOptions,
  loadTagOptions,
})

// 编辑中自动把表单落到 localStorage, 浏览器崩了 / 刷新了还能找回来
const { flushDraft } = useArticleDraft({ formModel, isDirty, loading: loadingArticle })
defineExpose({ confirmLeave, flushDraft })

const {
  revisionVisible,
  revisionLoading,
  revisions,
  selectedRevision,
  restoring,
  revisionError,
  revisionView,
  revisionDiff,
  openRevisions,
  selectRevision,
  handleRestore,
} = useArticleRevisions({ formModel, isDirty, reload: getArticleInfo })

const { handleDraft, handlePublish, handleSave } = useArticleSave({
  formModel,
  formSnapshot,
  setSavedSnapshot,
  formRef,
  publishStatus,
  publishAt,
  modalVisible,
  btnLoading,
  loadingArticle,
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

// 搜索 / 分享预览: 标题和摘要按搜索引擎常见长度截断;
// 没填摘要时用正文去掉 Markdown 记号后的开头
const previewVisible = ref(false)

/*
Cmd / Ctrl + S 保存草稿: 在编辑器里这是肌肉记忆, 顺手拦掉浏览器的「另存为」。
弹窗打开时不触发, 避免在选分类 / 看预览 / 恢复历史版本时把半截表单存成草稿。
页面在 KeepAlive 里: 只在激活时监听, 切走后摘掉, 不能在后台页面上抢快捷键。
*/
function onSaveShortcut(event) {
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') {
    return
  }
  event.preventDefault()
  if (modalVisible.value || previewVisible.value || revisionVisible.value) {
    return
  }
  handleDraft()
}
onMounted(() => document.addEventListener('keydown', onSaveShortcut))
onActivated(() => document.addEventListener('keydown', onSaveShortcut))
onDeactivated(() => document.removeEventListener('keydown', onSaveShortcut))
onBeforeUnmount(() => document.removeEventListener('keydown', onSaveShortcut))
// 预览里的站点名取自站点配置, 首次打开预览时才请求, 失败就用占位
const siteName = ref('我的博客')
let siteNameLoaded = false
async function openPreview() {
  previewVisible.value = true
  if (siteNameLoaded) {
    return
  }
  try {
    const resp = await api.getConfig()
    if (resp?.code === 0 && resp.data?.website_name) {
      siteName.value = resp.data.website_name
    }
  }
  catch {
    // 配置没取到不影响预览, 继续用占位名
  }
  siteNameLoaded = true
}
function plainText(md) {
  return (md ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
const seoTitle = computed(() => (formModel.value.title?.trim() || '未命名文章').slice(0, 60))
const seoDescription = computed(() => {
  const desc = formModel.value.desc?.trim()
  return (desc || plainText(formModel.value.content)).slice(0, 120)
})

// 发布前检查: 只列可能影响展示的问题, 不拦发布
const publishChecks = computed(() => {
  const checks = []
  const title = formModel.value.title?.trim() ?? ''
  if (title.length > 60) {
    checks.push({ key: 'title', text: `标题 ${title.length} 字，搜索结果里超过 60 字会被截断` })
  }
  if (!formModel.value.desc?.trim()) {
    checks.push({ key: 'desc', text: '没填文章描述，搜索结果和分享卡片会用正文开头代替' })
  }
  if (!formModel.value.img) {
    checks.push({ key: 'img', text: '没有封面图，文章列表里会显示默认封面' })
  }
  const chars = (formModel.value.content ?? '').replace(/\s+/g, '').length
  if (chars < 100) {
    checks.push({ key: 'short', text: `正文只有 ${chars} 字，确认不是只想发一段说说？` })
  }
  return checks
})

// 正文统计: 去掉空白后的字符数; 阅读时长按 400 字/分钟估算, 只做参考
const wordCount = computed(() => (formModel.value.content ?? '').replace(/\s+/g, '').length)
const readingMinutes = computed(() => wordCount.value ? Math.max(1, Math.round(wordCount.value / 400)) : 0)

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
        <span
          v-if="wordCount"
          class="mr-2 hidden shrink-0 text-xs text-gray-400 sm:inline"
          data-write-stats
        >{{ wordCount }} 字 · 约 {{ readingMinutes }} 分钟</span>
        <NButton ghost @click="openPreview">
          预览
        </NButton>
        <NButton v-if="formModel.id" ghost @click="openRevisions">
          <template #icon>
            <span class="i-mdi:history" />
          </template>
          历史版本
        </NButton>
        <NButton secondary :loading="btnLoading" title="保存草稿（Ctrl / ⌘ + S）" @click="handleDraft">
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
        <!-- 发布前检查: 只提示可能影响展示的问题, 不拦发布 -->
        <NAlert
          v-if="publishChecks.length"
          type="warning"
          title="发布前检查"
          class="mb-4"
          data-publish-checks
        >
          <ul class="text-sm space-y-1">
            <li v-for="check in publishChecks" :key="check.key">
              {{ check.text }}
            </li>
          </ul>
        </NAlert>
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
          <!-- 文章描述会进前台 meta description 和搜索/分享卡片, 空着时前台退回正文开头 -->
          <NFormItem label="文章描述" path="desc">
            <NInput
              v-model:value="formModel.desc"
              type="textarea"
              maxlength="200"
              show-count
              :autosize="{ minRows: 2, maxRows: 4 }"
              placeholder="显示在搜索结果和分享卡片里，留空时用正文开头代替"
            />
          </NFormItem>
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

      <CrudModal v-model:visible="previewVisible" title="搜索与分享预览" :show-footer="false">
        <div class="space-y-5">
          <section>
            <h3 class="mb-2 text-sm text-gray-500">
              搜索结果
            </h3>
            <div class="max-w-[600px] border border-gray-200 rounded p-4 dark:border-gray-700">
              <div class="truncate text-xs text-gray-500">
                {{ siteName }} › 文章
              </div>
              <div class="mt-1 truncate text-lg text-[#1a0dab]">
                {{ seoTitle }}
              </div>
              <p class="mt-1 max-h-10 overflow-hidden text-sm text-gray-600 dark:text-gray-300">
                {{ seoDescription || '摘要和正文都还是空的' }}
              </p>
            </div>
          </section>
          <section>
            <h3 class="mb-2 text-sm text-gray-500">
              分享卡片
            </h3>
            <div class="max-w-[360px] overflow-hidden border border-gray-200 rounded-lg dark:border-gray-700">
              <img
                :src="formModel.img ? convertImgUrl(formModel.img) : IMG_PLACEHOLDER"
                alt="分享封面预览"
                class="h-40 w-full object-cover"
              >
              <div class="p-3">
                <div class="font-medium">
                  {{ seoTitle }}
                </div>
                <p class="mt-1 max-h-10 overflow-hidden text-sm text-gray-500">
                  {{ seoDescription || '正文还没写' }}
                </p>
                <div class="mt-2 text-xs text-gray-400">
                  {{ siteName }}
                </div>
              </div>
            </div>
          </section>
        </div>
      </CrudModal>

      <RevisionDrawer
        v-model:show="revisionVisible"
        v-model:view="revisionView"
        :loading="revisionLoading"
        :error="revisionError"
        :revisions="revisions"
        :selected="selectedRevision"
        :diff="revisionDiff"
        :restoring="restoring"
        @select="selectRevision"
        @restore="handleRestore"
        @retry="openRevisions"
      />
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
