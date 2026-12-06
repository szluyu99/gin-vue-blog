<script setup>
import { debouncedWatch } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import api from '@/api'
import UModal from '@/components/ui/UModal.vue'
import { useAppStore } from '@/store'
import { highlightText } from '@/utils/highlight'
import { sanitizeHtml } from '@/utils/sanitize'

const appStore = useAppStore()
const router = useRouter()

const searchFlag = computed({
  get: () => appStore.searchFlag,
  set: val => appStore.setSearchFlag(val),
})

// 搜索关键字
const keyword = ref('')
// 搜索结果
const articleList = ref([])
// 请求进行中: 防抖的 300ms 加上网络时间, 不能先闪一下「找不到」
const searching = ref(false)

// 键盘选中的结果序号, -1 表示没有选中
const activeIndex = ref(-1)
// 结果列表容器, 用来把选中的行滚进可视区
const resultList = ref(null)

// 结果换了之后旧的高亮行没有意义
watch(articleList, () => {
  activeIndex.value = -1
})

// 请求序号: 慢的旧请求回来时不能覆盖新结果
let searchSeq = 0

// 防抖 watch, 节流: throttledWatch
debouncedWatch(
  keyword,
  () => {
    if (keyword.value) {
      handleSearch()
    }
    else {
      // 清空后让在途请求失效, 避免结果又冒出来
      searchSeq++
      articleList.value = []
      searching.value = false
    }
  },
  { debounce: 300 },
)

async function handleSearch() {
  const seq = ++searchSeq
  searching.value = true
  try {
    const resp = await api.searchArticles({ keyword: keyword.value })
    if (seq !== searchSeq) {
      return
    }
    articleList.value = resp.data ?? []
  }
  catch (err) {
    // 清空输入框时在途的请求可能被取消, 不当作错误
    console.error(err)
  }
  finally {
    // 只有最新一次请求能结束 loading, 旧请求回来时新请求可能还在跑
    if (seq === searchSeq) {
      searching.value = false
    }
  }
}

// ↑↓ 在结果里循环移动, 没有选中时按 ↓ 从第一条开始、按 ↑ 从最后一条开始
function moveActive(step) {
  const total = articleList.value.length
  if (!total) {
    return
  }
  if (activeIndex.value < 0) {
    activeIndex.value = step > 0 ? 0 : total - 1
  }
  else {
    activeIndex.value = (activeIndex.value + step + total) % total
  }
  nextTick(() => {
    const el = resultList.value?.children[activeIndex.value]
    el?.scrollIntoView?.({ block: 'nearest' })
  })
}

function openArticle(item) {
  if (!item) {
    return
  }
  searchFlag.value = false
  router.push(`/article/${item.id}`)
}

function handleKeydown(e) {
  // 中文输入法组词时的方向键/回车属于候选词选择, 不能拿来移动或打开搜索结果
  if (e.isComposing || e.keyCode === 229) {
    return
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    moveActive(1)
  }
  else if (e.key === 'ArrowUp') {
    e.preventDefault()
    moveActive(-1)
  }
  else if (e.key === 'Enter' && activeIndex.value >= 0) {
    e.preventDefault()
    openArticle(articleList.value[activeIndex.value])
  }
}
</script>

<template>
  <UModal v-model="searchFlag" aria-label="搜索" :width="600">
    <div class="m-0">
      <div class="mb-4 text-xl font-bold">
        本地搜索
      </div>
      <div>
        <div class="relative rounded-md shadow-sm">
          <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2">
            <div class="i-mdi:flash text-xl text-yellow" />
          </div>
          <input
            v-model="keyword"
            class="block w-full border-0 rounded-full py-2 pl-8 pr-5 text-main outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-primary/60"
            placeholder="输入文章标题或内容..."
            aria-label="搜索文章标题或内容"
            role="combobox"
            aria-autocomplete="list"
            aria-controls="article-search-results"
            :aria-expanded="articleList.length > 0"
            :aria-activedescendant="activeIndex >= 0 ? `article-search-option-${activeIndex}` : undefined"
            @keydown="handleKeydown"
          >
        </div>
        <hr class="my-4 border-1.5 border-color-divider border-dashed">
        <div class="h-[420px] overflow-y-auto">
          <ul v-if="articleList.length" id="article-search-results" ref="resultList" role="listbox" aria-label="搜索结果">
            <li
              v-for="(item, index) of articleList"
              :id="`article-search-option-${index}`"
              :key="item.id"
              class="rounded px-2 py-1 text-sm transition-colors"
              :class="{ 'bg-surface-soft': index === activeIndex }"
              role="option"
              :aria-selected="index === activeIndex"
            >
              <RouterLink :to="`/article/${item.id}`" @click="searchFlag = false">
                <span class="border-b-1 border-line border-solid text-lg" v-html="highlightText(item.title, keyword)" />
                <div class="ell-4 mt-1">
                  <p class="color-muted" v-html="sanitizeHtml(item.content)" />
                </div>
              </RouterLink>
              <hr class="my-3 border-1 border-divider border-dashed">
            </li>
          </ul>
          <div v-else-if="searching" role="status" class="text-sm color-muted">
            搜索中…
          </div>
          <div v-else-if="keyword" role="status">
            找不到您查询的内容：{{ keyword }}
          </div>
        </div>
        <!-- 弹窗最多显示 20 条, 长尾结果去独立搜索页翻页 -->
        <RouterLink
          v-if="keyword"
          :to="{ path: '/search', query: { keyword } }"
          class="mt-3 block text-center text-sm text-primary hover:underline"
          @click="searchFlag = false"
        >
          查看全部结果
        </RouterLink>
      </div>
    </div>
  </UModal>
</template>

<style scoped>
/* 省略文字最多 N 行 */
.ell-4 {
  display: -webkit-box;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
}
</style>
