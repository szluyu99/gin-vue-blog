import { computed, ref } from 'vue'

import api from '@/api'
import { latestOnly } from '@/utils/latest'
import { diffLines } from '@/utils/line-diff'

// 历史版本: 每次保存都会留一个标题+正文快照, 误覆盖时能找回
export function useArticleRevisions({ formModel, isDirty, reload }) {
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
      await reload()
    }
    catch (err) {
      console.error(err)
    }
    finally {
      restoring.value = false
    }
  }

  return {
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
  }
}
