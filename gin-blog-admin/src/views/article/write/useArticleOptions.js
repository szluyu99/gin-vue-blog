import { ref, watch } from 'vue'

import api from '@/api'

// 分类 / 标签下拉选项: 加载失败只标记自己的失败态, 发布弹窗里给「点击重试」,
// 否则用户看不到已有分类 / 标签
export function useArticleOptions(formModel) {
  const categoryOptions = ref([]) // 分类选项
  const tagOptions = ref([]) // 标签选项
  const categoryError = ref(false)
  const tagError = ref(false)
  let backTagOptions = [] // 备份标签选项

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

  // 监听已选标签, 实时更新可选择的标签
  watch(() => formModel.value.tag_names, (newVal) => {
    tagOptions.value = backTagOptions.filter(e => !newVal.includes(e.label))
  }, { deep: true })

  return {
    categoryOptions,
    tagOptions,
    categoryError,
    tagError,
    loadCategoryOptions,
    loadTagOptions,
  }
}
