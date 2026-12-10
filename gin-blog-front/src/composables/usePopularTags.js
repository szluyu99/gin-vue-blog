/*
热门标签

搜索页和搜索弹窗各要一份: 按公开文章数排序, 空标签不出现。
排序和请求放在这里, 两边只决定显示前几个; 模块级缓存让先打开的页面
拉一次就够, 之后打开弹窗、切回搜索页都不再重复请求接口。
失败不缓存, 下次打开再试 —— 标签只是入口, 不能挡住搜索本身。
*/
import { ref } from 'vue'

import api from '@/api'

let cache = null

function fetchTopTags() {
  if (!cache) {
    cache = api.getTags()
      .then(resp => (resp.data ?? [])
        .filter(tag => (tag.article_count ?? 0) > 0)
        .sort((a, b) => b.article_count - a.article_count))
      .catch((err) => {
        cache = null
        throw err
      })
  }
  return cache
}

/** 测试用: 清掉模块级缓存 */
export function resetPopularTagsCache() {
  cache = null
}

/**
 * @param {number} limit 最多显示几个; 0 / 不传表示全部
 */
export function usePopularTags(limit = 0) {
  const tags = ref([])
  const loading = ref(false)
  let loaded = false

  async function load() {
    if (loaded) {
      return
    }
    loaded = true
    loading.value = true
    try {
      const list = await fetchTopTags()
      tags.value = limit ? list.slice(0, limit) : list
    }
    catch (err) {
      console.error(err)
      tags.value = []
      // 这次没拉成: 下次打开还能再试, 不能把失败也缓存住
      loaded = false
    }
    finally {
      loading.value = false
    }
  }

  return { tags, loading, load }
}
