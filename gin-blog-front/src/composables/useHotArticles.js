/*
热门文章

文章详情页侧栏用: 阅读量只在 Redis 排行榜里, 和详情接口分开拉。
榜单在一次会话里是同一份, 用模块级缓存 —— 连续读几篇文章只请求一次,
后面的侧栏直接复用。失败不缓存, 下次进详情页再试。
*/
import { ref } from 'vue'

import api from '@/api'

let cache = null

function fetchHotArticles() {
  if (!cache) {
    cache = api.getHotArticles({ limit: 5 })
      .then(resp => resp.data ?? [])
      .catch((err) => {
        cache = null
        throw err
      })
  }
  return cache
}

/** 测试用: 清掉模块级缓存 */
export function resetHotArticlesCache() {
  cache = null
}

export function useHotArticles() {
  const list = ref([])
  const loading = ref(false)
  let loaded = false

  async function load() {
    if (loaded) {
      return
    }
    loaded = true
    loading.value = true
    try {
      list.value = await fetchHotArticles()
    }
    catch (err) {
      console.error(err)
      list.value = []
      // 这次没拉成: 下次打开详情页还能再试, 不能把失败也缓存住
      loaded = false
    }
    finally {
      loading.value = false
    }
  }

  return { list, loading, load }
}
