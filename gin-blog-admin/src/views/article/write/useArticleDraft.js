import { onDeactivated, watch } from 'vue'

/*
文章的本地草稿

未保存提醒只能拦住「主动离开」, 浏览器崩溃、刷新、断电这类情况什么都不会问。
编辑过程中把表单按 id 存进 localStorage (新文章用 new), 下次打开同一篇时
再问要不要恢复。

只存正文相关字段, status / publish_at 不存: 那是发布设置, 恢复时按当时的
真实状态重新决定, 不能把一篇已经公布的文章悄悄恢复成定时。存的内容不是
「已保存」, 恢复后仍算有改动, 离开时照常提醒。
*/

const DRAFT_PREFIX = 'gvb-article-draft:'
const DRAFT_DEBOUNCE = 800

const DRAFT_FIELDS = [
  'title',
  'content',
  'desc',
  'type',
  'img',
  'category_name',
  'tag_names',
  'series',
  'series_order',
  'original_url',
  'is_top',
]

export function draftKey(id) {
  return `${DRAFT_PREFIX}${id || 'new'}`
}

export function pickDraftForm(form) {
  const picked = {}
  for (const field of DRAFT_FIELDS) {
    picked[field] = form?.[field]
  }
  return picked
}

// 读写 storage 都可能抛 (隐私模式 / 站点数据被禁), 草稿功能不该影响编辑
export function readArticleDraft(id) {
  try {
    const raw = localStorage.getItem(draftKey(id))
    if (!raw) {
      return null
    }
    const draft = JSON.parse(raw)
    return draft?.form ? draft : null
  }
  catch {
    return null
  }
}

export function saveArticleDraft(id, form) {
  try {
    localStorage.setItem(draftKey(id), JSON.stringify({
      savedAt: Date.now(),
      form: pickDraftForm(form),
    }))
  }
  catch {
    // 存不进去只影响崩溃恢复, 不打断编辑
  }
}

export function clearArticleDraft(id) {
  try {
    localStorage.removeItem(draftKey(id))
  }
  catch {
    // 同上
  }
}

/**
 * 编辑中自动落本地草稿
 *
 * @param {object} deps
 * @param {import('vue').Ref<object>} deps.formModel 表单
 * @param {import('vue').ComputedRef<boolean>} deps.isDirty 和最近一次加载/保存相比是否有改动
 * @param {import('vue').Ref<boolean>} deps.loading 详情还在加载时不写, 否则会存下空表单
 */
export function useArticleDraft({ formModel, isDirty, loading }) {
  let timer = null

  function flush() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (!loading.value && isDirty.value) {
      saveArticleDraft(formModel.value.id, formModel.value)
    }
  }

  watch(formModel, () => {
    if (loading.value || !isDirty.value) {
      return
    }
    if (timer) {
      clearTimeout(timer)
    }
    timer = setTimeout(flush, DRAFT_DEBOUNCE)
  }, { deep: true })

  // keep-alive 切走时不再触发 watcher, 防抖里没落盘的那一次要补上
  onDeactivated(flush)

  return { flushDraft: flush }
}
