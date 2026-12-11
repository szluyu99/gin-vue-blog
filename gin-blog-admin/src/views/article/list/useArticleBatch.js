import { computed, ref } from 'vue'

import api from '@/api'

/**
 * 文章列表的行操作与批量操作
 *
 * 每个批量入口各自记一个「在途」标记, 防止确认后又快速点一次, 重复发同一批
 * 请求。选中的 id 优先用调用方传进来的, 没传才从表格当前勾选取, 这样行内
 * 操作也能复用同一套处理函数。
 *
 * @param {object} deps
 * @param {() => number[]} deps.getSelections 当前勾选的 id
 * @param {(resetPage?: boolean) => Promise<void> | void} deps.refresh 刷新列表
 * @param {import('vue').Ref<Array<{label: string, value: number}>>} deps.categoryOptions 分类下拉选项
 * @param {import('vue').Ref<Array<{label: string, value: string}>>} deps.seriesOptions 专栏下拉选项
 * @param {import('vue').Ref<Array<{label: string, value: number}>>} deps.tagOptions 标签下拉选项
 */
export function useArticleBatch({ getSelections, refresh, categoryOptions, seriesOptions, tagOptions }) {
  // 批量恢复在途
  const restoring = ref(false)
  // 批量转私密 / 转草稿在途
  const statusUpdating = ref(false)
  // 立即发布在途
  const publishingNow = ref(false)
  // 批量改分类: 弹窗选目标分类, 0 表示未分类
  const categoryModalVisible = ref(false)
  const batchCategoryId = ref(null)
  const categoryUpdating = ref(false)
  const batchCategoryOptions = computed(() => [
    { label: '未分类', value: 0 },
    ...categoryOptions.value,
  ])

  // 批量改专栏: 选一个已有专栏名, 或选「移出专栏」(空串)
  const seriesModalVisible = ref(false)
  const batchSeries = ref(null)
  const seriesUpdating = ref(false)
  const batchSeriesOptions = computed(() => [
    { label: '移出专栏', value: '' },
    ...seriesOptions.value,
  ])

  // 批量改标签: 一个弹窗里选「加 / 移除」和标签, 避免工具栏再堆两个按钮
  const tagModalVisible = ref(false)
  const batchTagIds = ref([])
  const batchTagMode = ref('add')
  const tagsUpdating = ref(false)

  function resolveIds(ids) {
    return ids?.length ? ids : getSelections()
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
      await refresh(false)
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
      await refresh(false)
    }
    catch (err) {
      console.error(err)
    }
  }

  // 回收站批量恢复: 一次删了很多篇时不用逐条点
  async function handleBatchRestore(ids = []) {
    const keys = resolveIds(ids)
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
      await refresh(false)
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
    const keys = resolveIds(ids)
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
      await refresh(false)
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
    const keys = resolveIds(ids)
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
      await refresh(false)
    }
    catch (err) {
      console.error(err)
    }
    finally {
      publishingNow.value = false
    }
  }

  function openBatchCategory() {
    if (!getSelections().length) {
      $message?.info('请选择要修改的数据')
      return
    }
    batchCategoryId.value = null
    categoryModalVisible.value = true
  }

  async function handleBatchCategory() {
    const keys = getSelections()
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
      await refresh(false)
    }
    catch (err) {
      console.error(err)
    }
    finally {
      categoryUpdating.value = false
    }
  }

  function openBatchSeries() {
    if (!getSelections().length) {
      $message?.info('请选择要修改的数据')
      return
    }
    batchSeries.value = null
    seriesModalVisible.value = true
  }

  async function handleBatchSeries() {
    const keys = getSelections()
    if (!keys.length) {
      $message?.info('请选择要修改的数据')
      return
    }
    if (batchSeries.value === null) {
      $message?.info('请选择目标专栏')
      return
    }
    if (seriesUpdating.value) {
      return
    }
    seriesUpdating.value = true
    try {
      await api.batchUpdateArticleSeries(keys, batchSeries.value)
      if (batchSeries.value) {
        $message?.success(`已把 ${keys.length} 篇文章归到专栏「${batchSeries.value}」`)
      }
      else {
        $message?.success(`已把 ${keys.length} 篇文章移出专栏`)
      }
      seriesModalVisible.value = false
      await refresh(false)
    }
    catch (err) {
      console.error(err)
    }
    finally {
      seriesUpdating.value = false
    }
  }

  function openBatchTags() {
    if (!getSelections().length) {
      $message?.info('请选择要修改的数据')
      return
    }
    batchTagIds.value = []
    batchTagMode.value = 'add'
    tagModalVisible.value = true
  }

  async function handleBatchTags() {
    const keys = getSelections()
    if (!keys.length) {
      $message?.info('请选择要修改的数据')
      return
    }
    if (!batchTagIds.value.length) {
      $message?.info('请选择标签')
      return
    }
    if (tagsUpdating.value) {
      return
    }
    tagsUpdating.value = true
    try {
      await api.batchUpdateArticleTags(keys, batchTagIds.value, batchTagMode.value)
      const action = batchTagMode.value === 'add' ? '添加' : '移除'
      $message?.success(`已为 ${keys.length} 篇文章${action} ${batchTagIds.value.length} 个标签`)
      tagModalVisible.value = false
      await refresh(false)
    }
    catch (err) {
      console.error(err)
    }
    finally {
      tagsUpdating.value = false
    }
  }

  return {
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
    batchTagOptions: tagOptions,
    openBatchTags,
    handleBatchTags,
  }
}
