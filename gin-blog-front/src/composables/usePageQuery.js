import { ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/** 把地址栏里的 page 解析成正整数, 非法值当作第 1 页 */
export function parsePageQuery(value) {
  const page = Number.parseInt(value, 10)
  return Number.isInteger(page) && page > 0 ? page : 1
}

/**
 * 地址里的页码超出总页数时收回到最后一页
 *
 * 手改地址或删了几篇文章之后, ?page=99 会请求到一个空列表, 看起来像「还没有文章」。
 * 没有数据时也回到第 1 页, 不在一个空页上停着。
 */
export function clampPage(page, total, pageSize) {
  const last = Math.max(1, Math.ceil(total / pageSize))
  return Math.min(page, last)
}

/**
 * 把列表页码写进地址栏
 *
 * 翻到第 3 页后刷新、分享链接、从详情页按后退, 都应该回到第 3 页。
 * 页码变化用 replace 写回, 不在浏览器历史里堆一串「第 1 页 → 第 2 页」;
 * 浏览器前进 / 后退改变了地址里的 page 时, 同步回当前页码。
 *
 * @returns {import('vue').Ref<number>} 当前页码, 从 1 开始
 */
export function usePageQuery() {
  const route = useRoute()
  const router = useRouter()
  const page = ref(parsePageQuery(route.query.page))

  // 后退 / 前进到另一个页码时组件不会重建, 靠地址栏把页码同步回来
  watch(() => route.query.page, (value) => {
    const next = parsePageQuery(value)
    if (next !== page.value) {
      page.value = next
    }
  })

  // 第 1 页不带参数, 地址保持干净; 其余参数(分类名、关键字)原样保留。
  // immediate: 初始值非法 (page=abc / 0 / 3.5) 时本地已按合法页处理,
  // 地址栏还留着原值, 打开时同步一次, 分享出去的链接和实际看到的页一致
  watch(page, (value) => {
    const next = value > 1 ? String(value) : undefined
    const current = route.query.page === undefined ? '' : String(route.query.page)
    if (current === (next ?? '')) {
      return
    }
    router.replace({ query: { ...route.query, page: next } })
  }, { immediate: true })

  return page
}
