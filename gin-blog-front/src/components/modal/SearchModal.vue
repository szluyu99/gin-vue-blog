<script setup>
import { debouncedWatch } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import api from '@/api'
import UEmpty from '@/components/ui/UEmpty.vue'
import UModal from '@/components/ui/UModal.vue'
import { usePopularTags } from '@/composables/usePopularTags'
import { hasReadHistory } from '@/composables/useReadHistory'
import { useAppStore } from '@/store'
import { tagArticlesPath } from '@/utils'
import { FIELD_LIMITS } from '@/utils/limits'
import { loadPosition } from '@/utils/readingProgress'
import { sanitizeHtml } from '@/utils/sanitize'
import { addHistory, clearHistory, loadHistory, removeHistory } from '@/utils/searchHistory'

const appStore = useAppStore()
const router = useRouter()

const searchFlag = computed({
  get: () => appStore.searchFlag,
  set: val => appStore.setSearchFlag(val),
})

// 读到一半的文章标出进度, 读完的只标「已读」
function readBadge(id) {
  const percent = loadPosition(id)
  return percent ? `读到 ${percent}%` : '已读'
}

// 搜索关键字
const keyword = ref('')
// 真正拿去搜的词: 首尾空白不算内容, 只敲空格时不该发请求, 也不该显示「找不到」
const trimmedKeyword = computed(() => keyword.value.trim())
// 搜索结果
const articleList = ref([])
// 这批结果属于哪个关键词: 输入框换词后到新结果回来前, 旧结果不能继续显示,
// 否则 300ms 防抖 + 网络期间按回车会打开上一个关键词的文章
const resultsFor = ref('')
// 当前关键词还没有对应结果: 显示「搜索中」而不是「找不到」
const resultsPending = computed(() => !!trimmedKeyword.value && resultsFor.value !== trimmedKeyword.value)
// 请求进行中: 防抖的 300ms 加上网络时间, 不能先闪一下「找不到」
const searching = ref(false)
// 搜索失败要和「找不到」分开, 也不能把上一次的结果留在新关键词下面
const searchError = ref(false)

// 键盘选中的结果序号, -1 表示没有选中
const activeIndex = ref(-1)
// 结果列表容器, 用来把选中的行滚进可视区
const resultList = ref(null)

// 最近搜过的词: 输入框为空时显示, 点一下就填回去
const history = ref(loadHistory())

// 热门标签: 和搜索页共用缓存, 先打开的页面拉一次; 这里只取前 8 个
const { tags: popularTags, load: loadPopularTags } = usePopularTags(8)
function pickTag(tag) {
  appStore.setSearchFlag(false)
  router.push(tagArticlesPath(tag))
}

// 请求序号: 慢的旧请求回来时不能覆盖新结果
let searchSeq = 0
/*
每打开一次弹窗: 刷新历史(别的标签页里搜过的也能看到), 并把上一次的关键词清掉。
以前只关不重置, keyword 会一直留着, 下次打开看到的是上次的结果,
「最近搜索」只在第一次打开时出现过。
*/
// immediate: GlobalModal 是先把 searchFlag 置 true 再挂载本组件的,
// 第一次打开时 flag 变化早于 watch 建立, 不加 immediate 就永远不跑,
// 首次搜索看不到热门标签
watch(searchFlag, (open) => {
  if (!open)
    return
  history.value = loadHistory()
  keyword.value = ''
  articleList.value = []
  resultsFor.value = ''
  activeIndex.value = -1
  // 上一次关闭前发起的请求、失败提示都属于上一次打开, 不能带进来;
  // 序号 +1 让在途请求回来时对不上号, 直接丢弃
  searchSeq++
  searching.value = false
  searchError.value = false
  // 空闲时给一个入口; 只拉一次, 之后打开都直接用
  loadPopularTags()
}, { immediate: true })
function useHistory(word) {
  keyword.value = word
}
function clearAllHistory() {
  clearHistory()
  history.value = []
}

// 只想删掉某一条时不用清空全部
function removeWord(word) {
  history.value = removeHistory(word)
}

// 结果换了之后旧的高亮行没有意义
watch(articleList, () => {
  activeIndex.value = -1
})
// 换了关键词, 旧结果立即失效, 高亮也要复位
watch(keyword, () => {
  activeIndex.value = -1
})

// 中文输入法组词期间 v-model 也会跟着拼音变: 这时的半截词不发搜索,
// 等选完字 (compositionend) 再按最终的关键词搜一次
const composing = ref(false)
function onCompositionEnd() {
  composing.value = false
  if (trimmedKeyword.value) {
    handleSearch()
  }
}

// 防抖 watch, 节流: throttledWatch
debouncedWatch(
  keyword,
  () => {
    if (composing.value) {
      return
    }
    if (trimmedKeyword.value) {
      handleSearch()
    }
    else {
      // 清空后让在途请求失效, 避免结果又冒出来
      searchSeq++
      articleList.value = []
      resultsFor.value = ''
      searching.value = false
      searchError.value = false
    }
  },
  { debounce: 300 },
)

async function handleSearch() {
  const word = trimmedKeyword.value
  if (!word) {
    return
  }
  const seq = ++searchSeq
  searching.value = true
  searchError.value = false
  try {
    const resp = await api.searchArticles({ keyword: word })
    if (seq !== searchSeq) {
      return
    }
    articleList.value = resp.data ?? []
    resultsFor.value = word
  }
  catch (err) {
    // 清空输入框时在途的请求可能被取消, 不当作错误
    console.error(err)
    if (seq === searchSeq) {
      searchError.value = true
      articleList.value = []
      resultsFor.value = word
    }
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
  // 结果还不属于当前关键词时, 不能拿旧列表来移动高亮
  if (resultsFor.value !== trimmedKeyword.value) {
    return
  }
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

function openArticle(item, event) {
  if (!item) {
    return
  }
  // 防抖 / 请求返回前, 旧结果不能当作当前关键词的结果打开
  if (resultsFor.value !== trimmedKeyword.value) {
    return
  }
  rememberKeyword()
  // 结果选项不是 <a>, 但 Ctrl / Cmd / Shift+点击沿用浏览器的习惯:
  // 新标签打开, 当前弹窗不关
  if (event?.metaKey || event?.ctrlKey || event?.shiftKey) {
    // 用 router.resolve 拼出带 base / hash 的地址: 直接写 /article/x 在
    // GitHub Pages 演示站或子路径部署下会 404
    window.open(router.resolve(`/article/${item.id}`).href, '_blank', 'noopener,noreferrer')
    return
  }
  searchFlag.value = false
  router.push(`/article/${item.id}`)
}

// 只在真的打开了结果时才记: 边打字边搜索会把半截词也存进来
function rememberKeyword() {
  if (trimmedKeyword.value)
    history.value = addHistory(trimmedKeyword.value)
}

function viewAll() {
  rememberKeyword()
  searchFlag.value = false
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
  else if (e.key === 'Enter') {
    e.preventDefault()
    if (activeIndex.value >= 0) {
      openArticle(articleList.value[activeIndex.value])
      return
    }
    // 没有选中项时回车和「查看全部」一样去搜索页: 以前输入框不在 form 里,
    // 回车完全没反应, 和独立搜索页的行为也不一致
    if (!trimmedKeyword.value) {
      return
    }
    rememberKeyword()
    searchFlag.value = false
    router.push({ path: '/search', query: { keyword: trimmedKeyword.value } })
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
            :maxlength="FIELD_LIMITS.searchKeyword"
            class="block w-full border-0 rounded-full py-2 pl-8 pr-5 text-main outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-primary/60"
            placeholder="输入文章标题或内容，多个词用空格分开"
            aria-label="搜索文章标题或内容"
            role="combobox"
            aria-autocomplete="list"
            autocomplete="off"
            aria-controls="article-search-results"
            :aria-expanded="articleList.length > 0 && resultsFor === trimmedKeyword"
            :aria-activedescendant="activeIndex >= 0 ? `article-search-option-${activeIndex}` : undefined"
            @compositionstart="composing = true"
            @compositionend="onCompositionEnd"
            @keydown="handleKeydown"
          >
        </div>
        <hr class="my-4 border-1.5 border-color-divider border-dashed">
        <!-- 结果区固定高度、自己滚动: 给容器加 tabindex, 键盘用户才能滚动它
             (选项本身不可聚焦, axe 的 scrollable-region-focusable 会报) -->
        <div class="search-results h-[420px] overflow-y-auto" tabindex="0" role="region" aria-label="搜索内容">
          <ul v-if="articleList.length && resultsFor === trimmedKeyword" id="article-search-results" ref="resultList" role="listbox" aria-label="搜索结果">
            <li
              v-for="(item, index) of articleList"
              :id="`article-search-option-${index}`"
              :key="item.id"
              class="cursor-pointer rounded px-2 py-1 text-sm transition-colors"
              :class="{ 'bg-surface-soft': index === activeIndex }"
              role="option"
              :aria-selected="index === activeIndex"
              @click="openArticle(item, $event)"
            >
              <!-- role=option 里不能再套链接: 读屏会把「选项」和「链接」念两层,
                   axe 也会报 nested-interactive。点击由选项自己处理,
                   键盘走输入框的 ↑↓ 选中、Enter 打开 -->
              <span class="border-b-1 border-line border-solid text-lg" v-html="sanitizeHtml(item.title)" />
              <span
                v-if="hasReadHistory(item.id)"
                class="ml-2 inline-flex items-center rounded-full bg-primary/8 px-2 align-middle text-xs text-primary"
              >
                <span class="i-mdi:check-circle-outline mr-1" aria-hidden="true" /> {{ readBadge(item.id) }}
              </span>
              <div class="ell-4 mt-1">
                <p class="color-muted" v-html="sanitizeHtml(item.content)" />
              </div>
              <hr class="my-3 border-1 border-divider border-dashed">
            </li>
          </ul>
          <div v-else-if="searching || resultsPending" role="status" class="text-sm color-muted">
            搜索中…
          </div>
          <div v-else-if="searchError" role="status" class="text-sm color-muted">
            搜索失败，请稍后重试
            <button type="button" class="ml-1 text-primary" @click="handleSearch">
              重试
            </button>
          </div>
          <UEmpty
            v-else-if="trimmedKeyword" data-empty="modal-no-result" role="status"
            icon="i-mdi:file-search-outline" :title="`找不到您查询的内容：${trimmedKeyword}`"
            description="换个关键字试试，或到独立搜索页翻一翻"
            fill
          />
          <!-- 没输入内容且搜过东西: 显示最近搜过的词 -->
          <div v-else-if="history.length" class="space-y-2">
            <div class="flex items-center justify-between text-xs color-muted">
              <span>最近搜索</span>
              <button type="button" class="hover:text-primary" @click="clearAllHistory">
                清空
              </button>
            </div>
            <div class="flex flex-wrap gap-2">
              <div
                v-for="word in history"
                :key="word"
                class="max-w-full flex items-center rounded-full bg-surface-soft pl-3 pr-1"
              >
                <button
                  type="button"
                  class="max-w-full truncate py-1 text-sm transition-colors hover:text-primary"
                  @click="useHistory(word)"
                >
                  {{ word }}
                </button>
                <button
                  type="button"
                  class="h-6 w-6 flex shrink-0 items-center justify-center rounded-full color-muted transition-colors hover:bg-primary/12 hover:text-primary"
                  :aria-label="`删除搜索记录：${word}`"
                  @click="removeWord(word)"
                >
                  <span class="i-mdi:close text-sm" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
          <!-- 第一次打开、没有历史词: 结果区是一块 420px 的空白, 给个提示和键盘用法 -->
          <UEmpty
            v-else data-empty="search-hint"
            icon="i-mdi:magnify" title="输入关键字搜索站内文章"
            description="↑ ↓ 选择结果 · Enter 打开 · Esc 关闭"
            fill
          />
          <!-- 没输关键字时列出有文章的热门标签, 点进去直接看该标签下的文章 -->
          <div v-if="!trimmedKeyword && popularTags.length" class="mt-4 space-y-2" data-modal-popular-tags>
            <div class="text-xs color-muted">
              热门标签
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="tag in popularTags"
                :key="tag.id"
                type="button"
                class="max-w-full truncate rounded-full bg-surface-soft px-3 py-1 text-sm transition-colors hover:bg-primary/12 hover:text-primary"
                @click="pickTag(tag)"
              >
                {{ tag.name }}
                <span class="text-xs color-muted">{{ tag.article_count }}</span>
              </button>
            </div>
          </div>
        </div>
        <!-- 弹窗最多显示 20 条, 长尾结果去独立搜索页翻页 -->
        <RouterLink
          v-if="trimmedKeyword"
          :to="{ path: '/search', query: { keyword: trimmedKeyword } }"
          class="mt-3 block text-center text-sm text-primary hover:underline"
          @click="viewAll"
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

/* 结果区可以 Tab 聚焦后用方向键滚动, 要有看得见的焦点框 */
.search-results:focus-visible {
  outline: 2px solid rgb(var(--c-primary) / 0.6);
  outline-offset: 2px;
  border-radius: 8px;
}
</style>
