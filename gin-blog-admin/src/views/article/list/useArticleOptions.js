import { ref } from 'vue'

import api from '@/api'

/**
 * 筛选栏的三个下拉选项: 分类 / 标签 / 专栏
 *
 * 每个都记一个失败态: 下拉框不能只是空的, 提示里给一个点击重试的入口。
 * 拦截器已经弹过一次错误提示, 这里只维护失败态, 不再重复弹。
 */
export function useArticleOptions() {
  const categoryOptions = ref([])
  const tagOptions = ref([])
  const seriesOptions = ref([])
  const categoryError = ref(false)
  const tagError = ref(false)
  const seriesError = ref(false)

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

  return {
    categoryOptions,
    tagOptions,
    seriesOptions,
    categoryError,
    tagError,
    seriesError,
    loadCategoryOptions,
    loadTagOptions,
    loadSeriesOptions,
  }
}
