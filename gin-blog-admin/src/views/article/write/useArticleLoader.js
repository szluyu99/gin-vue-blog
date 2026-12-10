import { nextTick, ref } from 'vue'
import { useRoute } from 'vue-router'

import api from '@/api'
import { formatDate } from '@/utils'
import { latestOnly } from '@/utils/latest'

import { clearArticleDraft, readArticleDraft } from './useArticleDraft'

// 详情加载与本地草稿恢复: 新建 / 编辑两条路径的表单初始化,
// 以及「服务端和本地草稿谁更新」的判断都在这里
export function useArticleLoader({ formModel, formSnapshot, markSaved, loadCategoryOptions, loadTagOptions }) {
  const route = useRoute()

  // 编辑已有文章时, 拉详情失败不能留一个空编辑器: 看着像正文被清空, 点保存还会变成新建
  const loadError = ref(false)
  // 详情还没回来: 这期间不能编辑、不能保存, 否则点「保存草稿」会因为还没有 id
  // 新建一篇重复草稿, 刚输入的内容也会被晚到的详情覆盖
  const loadingArticle = ref(false)
  const latestArticle = latestOnly()

  async function fetchData() {
    getArticleInfo()
    // 拦截器已经弹过错误提示, 这里只维护下拉框自己的失败态
    loadCategoryOptions()
    loadTagOptions()
    await nextTick()
  }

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

  return { loadError, loadingArticle, fetchData, getArticleInfo }
}
