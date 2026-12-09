<script setup>
import { computed, onMounted, ref } from 'vue'
import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import { tagArticlesPath } from '@/utils'

const loading = ref(true)
const loadError = ref(false)
const tagList = ref([])

async function getTags() {
  loading.value = true
  // loadError 只在成功时清, 重试过程中不闪「共 0 个标签」「还没有标签」
  // 补 catch 并把 loading 放到 finally: 以前失败会留下未捕获的 rejection,
  // 而且页面永远停在加载态
  try {
    const resp = await api.getTags()
    loadError.value = false
    tagList.value = resp.data || []
  }
  catch (err) {
    console.error(err)
    loadError.value = true
  }
  finally {
    loading.value = false
  }
}

onMounted(getTags)

// 字号按文章数映射
//
// 之前是 15~30px 纯随机, 标签云"字越大越热门"的语义完全没了 ——
// 实测出现过 6 篇文章的标签比 2 篇的还小。接口的 article_count 直接能用。
const MIN_SIZE = 15
const MAX_SIZE = 30

const countRange = computed(() => {
  const counts = tagList.value.map(t => t.article_count ?? 0)
  return { min: Math.min(...counts), max: Math.max(...counts) }
})

function fontSize(tag) {
  const { min, max } = countRange.value
  // 所有标签文章数一样时没有可比性, 统一取中间值, 不要都顶到最大
  if (!Number.isFinite(min) || max === min) {
    return Math.round((MIN_SIZE + MAX_SIZE) / 2)
  }
  const ratio = ((tag.article_count ?? 0) - min) / (max - min)
  return Math.round(MIN_SIZE + (MAX_SIZE - MIN_SIZE) * ratio)
}

// 配色改成固定色板, 按 id 取
//
// 原来是 `#${Math.floor(Math.random() * 16777215).toString(16)}`, 两个问题:
// 1. 约 6% 的概率生成不足 6 位的十六进制(如 #a3f2c), 是无效色值, 浏览器直接忽略
// 2. 随机色不保证对比度, 可能生成接近背景的浅色, 暗色模式下更没保障
// 按 id 取还有个好处: 同一个标签每次进来颜色是一样的, 不会跳
// 具体色值在 themes.css 的 --tag-1..8, 浅色 / 深色各一套, 每色都过 4.5:1
const COLORS = Array.from({ length: 8 }, (_, i) => `var(--tag-${i + 1})`)

function color(tag) {
  return COLORS[tag.id % COLORS.length]
}
</script>

<template>
  <BannerPage :loading="loading" title="标签" label="tag" card>
    <LoadFailed v-if="loadError" :loading="loading" @retry="getTags" />
    <template v-else>
      <!-- 横幅上已经写着"标签"了, 这里只说明数量 -->
      <p class="text-center text-muted">
        共 {{ tagList.length }} 个标签
      </p>
      <div class="mt-7 flex flex-wrap items-center justify-center gap-2">
        <!-- hover 从 scale-130 收到 110: 站内其他地方都是 110, 放大三成在标签云里
           会把相邻标签挤开; 悬停色用主色而不是强调色: 15px 的标签按小字算,
           强调色在白底上不到 4.5:1, 主色则每种风格都守住了这条线。
           数量原来只在 title 提示里, 触屏和键盘都看不到, 现在直接摆在标签右侧 -->
        <RouterLink
          v-for="t of tagList" :key="t.id" :to="tagArticlesPath(t)"
          :style="{ 'font-size': `${fontSize(t)}px`, 'color': color(t) }"
          :title="`${t.name} - ${t.article_count ?? 0} 篇`"
          class="inline-flex items-baseline gap-1.5 border border-line rounded-full bg-surface-soft px-3 py-1 leading-tight transition-300 hover:scale-105 hover:border-primary/40 hover:bg-primary/8"
        >
          <span>{{ t.name }}</span>
          <span class="text-xs color-muted font-sans tabular-nums">{{ t.article_count ?? 0 }}</span>
        </RouterLink>
      </div>

      <UEmpty
        v-if="!loading && !tagList.length"
        icon="i-mdi:tag-outline" title="还没有标签" compact
      />
    </template>
  </BannerPage>
</template>
