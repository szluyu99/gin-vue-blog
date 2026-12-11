<script setup>
import {
  NAlert,
  NAvatar,
  NButton,
  NCard,
  NEmpty,
  NGi,
  NGrid,
  NProgress,
  NSkeleton,
  NStatistic,
  NTag,
} from 'naive-ui'
import { computed, onActivated, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'

import api from '@/api'
import AppPage from '@/components/common/AppPage.vue'
import { useUserStore } from '@/store'
import { formatDate } from '@/utils'

// 组件名必须和菜单名一致, 后台菜单的「缓存」(KeepAlive) 才会生效
defineOptions({ name: '首页' })

// 不解构 store: 解构后失去响应性, getUserInfo() 回来后这里的昵称和头像不会更新
const userStore = useUserStore()

const homeInfo = ref({
  view_count: 0,
  user_count: 0,
  article_count: 0,
  message_count: 0,
  favorite_count: 0,
  view_trend: [],
  visitor_area: [],
})

// 待处理事项: 数字都来自各自列表接口的 total, 不需要新增后端接口
const todo = ref({ comment: 0, message: 0, recycle: 0, online: 0 })
const latestArticles = ref([])
const categoryStat = ref([])
const loginLogs = ref([])
const loading = ref(true)
// 某一块接口失败时页面会显示成 0, 需要明确告诉管理员并给刷新入口
const loadError = ref(false)
const failedCount = ref(0)
// 刷新按钮只发一轮请求: 连点时后一次不能把前一次的结果/失败数覆盖成中间态
const refreshing = ref(false)

const STATUS_MAP = {
  1: { text: '公开', type: 'success' },
  2: { text: '私密', type: 'warning' },
  3: { text: '草稿', type: 'default' },
}

// 分类分布用条形图展示占比, 按最大值归一化(不是按总数), 差异看得更清楚
const maxCategoryCount = computed(() =>
  Math.max(1, ...categoryStat.value.map(c => c.article_count ?? 0)),
)

/*
访问趋势: 后端返回最近 14 天, 缺的日期已经补成 0, 直接按顺序画

不引图表库, 用 div 高度百分比画柱状, 和分类分布同一套做法。
同样按最大值归一化: 按总数算的话平峰期每根柱子都是一条细线。
*/
const viewTrend = computed(() => homeInfo.value.view_trend ?? [])
const maxTrendCount = computed(() => Math.max(1, ...viewTrend.value.map(d => d.count ?? 0)))
const trendTotal = computed(() => viewTrend.value.reduce((sum, d) => sum + (d.count ?? 0), 0))

// 访客地域: 后端已按人数倒序并截断, 这里只负责归一化画条形
const visitorArea = computed(() => homeInfo.value.visitor_area ?? [])
const maxAreaCount = computed(() => Math.max(1, ...visitorArea.value.map(a => a.count ?? 0)))

// 数字是按筛选条件统计的 (待审核 = is_review false, 回收站 = is_delete true),
// 点进去要落在同一个筛选标签上, 否则显示的是「全部」, 和刚看到的数字对不上
const todoItems = computed(() => [
  { label: '待审核评论', value: todo.value.comment, path: '/message/comment', query: { tab: 'not_review' } },
  { label: '待审核留言', value: todo.value.message, path: '/message/leave-msg', query: { tab: 'not_review' } },
  { label: '回收站文章', value: todo.value.recycle, path: '/article/list', query: { tab: 'delete' } },
  { label: '当前在线用户', value: todo.value.online, path: '/user/online' },
])

// 每块数据独立取, 用 allSettled: 某个接口挂了不该让整个面板空着
// 返回失败的块数, 交给 refresh 汇总成顶部的提示
async function fetchDashboard() {
  loading.value = true
  const results = await Promise.allSettled([
    api.getComments({ page_num: 1, page_size: 1, is_review: false }),
    api.getMessages({ page_num: 1, page_size: 1, is_review: false }),
    api.getArticles({ page_num: 1, page_size: 1, is_delete: true }),
    api.getArticles({ page_num: 1, page_size: 5, is_delete: false }),
    api.getCategorys({ page_num: 1, page_size: 100 }),
    api.getLoginLogs({ page_num: 1, page_size: 5 }),
    api.getOnlineUsers({ keyword: '' }),
  ])
  const [comment, message, recycle, articles, categories, logs, online] = results

  const total = r => (r.status === 'fulfilled' ? r.value?.data?.total ?? 0 : 0)
  const list = r => (r.status === 'fulfilled' ? r.value?.data?.page_data ?? [] : [])

  todo.value = {
    comment: total(comment),
    message: total(message),
    recycle: total(recycle),
    online: online.status === 'fulfilled' ? (online.value?.data ?? []).length : 0,
  }
  latestArticles.value = list(articles)
  loginLogs.value = list(logs)
  categoryStat.value = list(categories)
    .slice()
    .sort((a, b) => (b.article_count ?? 0) - (a.article_count ?? 0))
    .slice(0, 5)
  loading.value = false
  return results.filter(r => r.status === 'rejected').length
}

async function fetchHomeInfo() {
  // 裸 await 会在接口失败时留下未捕获的 rejection;
  // data 为空时也不能让 homeInfo 变成 null, 模板里要取它的字段
  try {
    const res = await api.getHomeInfo()
    if (res.data) {
      homeInfo.value = res.data
    }
    return 0
  }
  catch (err) {
    console.error(err)
    return 1
  }
}

async function refresh() {
  if (refreshing.value) {
    return
  }
  refreshing.value = true
  loadError.value = false
  failedCount.value = 0
  try {
    const [dashboardFailed, homeFailed] = await Promise.all([fetchDashboard(), fetchHomeInfo()])
    failedCount.value = dashboardFailed + homeFailed
    loadError.value = failedCount.value > 0
  }
  finally {
    refreshing.value = false
  }
}

onMounted(() => {
  getOneSentence()
  refresh()
})

// 页面在 KeepAlive 里: 从评论 / 留言页处理完待办切回来时, 不刷新的话
// 待审核数、最新文章、统计一直是首次进入时的快照。首次激活紧跟在
// onMounted 后面, 跳过; 手动「刷新」按钮仍然保留
let activatedOnce = false
onActivated(() => {
  if (!activatedOnce) {
    activatedOnce = true
    return
  }
  refresh()
})

// 一言: 每次进后台看到一句新的文案
// 接口在部分网络下不通, 兜底从内置文案里随机取一句, 而不是固定显示同一句
const FALLBACK_SENTENCES = [
  '宠辱不惊，看庭前花开花落；去留无意，望天上云卷云舒。',
  '书山有路勤为径，学海无涯苦作舟。',
  '纸上得来终觉浅，绝知此事要躬行。',
  '不积跬步，无以至千里；不积小流，无以成江海。',
  '路漫漫其修远兮，吾将上下而求索。',
  '业不可不勤，勤则百弊自去。',
  '博观而约取，厚积而薄发。',
]
function randomSentence() {
  return FALLBACK_SENTENCES[Math.floor(Math.random() * FALLBACK_SENTENCES.length)]
}

// 先用内置文案填上, 一言回来了再替换
// 实测 v1.hitokoto.cn 要 0.9~1.5s, 之前这段时间这行是空的
const sentence = ref(randomSentence())
async function getOneSentence() {
  try {
    // 超时就放弃, 不然接口挂着时这个 promise 一直悬着
    const resp = await fetch('https://v1.hitokoto.cn?c=i', { signal: AbortSignal.timeout(2000) })
    const data = await resp.json()
    if (data?.hitokoto) {
      sentence.value = data.hitokoto
    }
  }
  catch {
    // 保持内置文案
  }
}
</script>

<template>
  <AppPage>
    <NAlert v-if="loadError" type="warning" class="mb-4" title="部分数据加载失败">
      <div class="flex items-center justify-between gap-4">
        <span>有 {{ failedCount }} 项数据没加载出来，页面上的 0 可能不是真实值。</span>
        <NButton size="small" :loading="refreshing" :disabled="refreshing" @click="refresh">
          刷新
        </NButton>
      </div>
    </NAlert>
    <div class="flex-1">
      <!-- 问候 -->
      <div class="bg-brand relative overflow-hidden rounded-[16px] p-6 text-white shadow-lg">
        <!-- 右上角的装饰圆, 只是让色块不那么平 -->
        <div class="absolute right-[-60px] top-[-80px] h-[220px] w-[220px] rounded-full bg-white/10" aria-hidden="true" />
        <div class="absolute bottom-[-90px] right-[120px] h-[160px] w-[160px] rounded-full bg-white/8" aria-hidden="true" />
        <div class="relative flex items-center">
          <NAvatar
            round :size="64" :src="userStore.avatar"
            :img-props="{ alt: '当前用户头像' }"
            class="flex-shrink-0 ring-4 ring-white/30"
          />
          <div class="ml-5 min-w-0">
            <p class="text-xl font-semibold">
              你好, {{ userStore.nickname }}
            </p>
            <p class="mt-1 truncate text-sm op-85">
              {{ sentence }}
            </p>
          </div>
          <!-- 原来这里是两张 badgen.net 的徽章图片, 实测要 3.3s 才回来, 而且没写宽高,
               外网不通时高度塌成 0、整块跟着抖。改成一个普通链接, 不依赖外部服务 -->
          <div class="ml-auto flex items-center lt-sm:hidden">
            <a
              class="flex items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 text-sm transition-300 hover:bg-white/25"
              href="https://github.com/szluyu99/gin-vue-blog"
              target="_blank" rel="noopener noreferrer"
            >
              <span class="i-mdi:github text-xl" />
              项目仓库
            </a>
          </div>
        </div>
      </div>

      <!-- 总量统计: 图标色改用语义色 token, 原来是四个硬编码 hex。
           有对应列表页的数字做成链接, 中键新开 / 复制地址都可用 -->
      <NGrid class="mt-4" x-gap="12" y-gap="12" cols="2 s:6" responsive="screen">
        <NGi
          v-for="item of [
            { icon: 'i-fa6-solid:users', color: 'text-primary', bg: 'stat-primary', label: '访问量', key: 'view_count' },
            { icon: 'i-heroicons:users-solid', color: 'text-success', bg: 'stat-success', label: '用户量', key: 'user_count', to: '/user/list' },
            { icon: 'i-material-symbols:article', color: 'text-info', bg: 'stat-info', label: '文章量', key: 'article_count', to: '/article/list?tab=public' },
            { icon: 'i-mdi:calendar-clock', color: 'text-info', bg: 'stat-info', label: '待发布', key: 'scheduled_count', to: '/article/list?tab=scheduled' },
            { icon: 'i-bxs:comment-dots', color: 'text-warning', bg: 'stat-warning', label: '留言量', key: 'message_count', to: '/message/leave-msg' },
            { icon: 'i-mdi:bookmark', color: 'text-danger', bg: 'stat-danger', label: '收藏量', key: 'favorite_count', to: '/article/list?sort=favorite' },
          ]" :key="item.key"
        >
          <!-- div 带上 undefined 的 to 不会渲染出属性, 不需要再拆一份卡片 -->
          <component :is="item.to ? RouterLink : 'div'" :to="item.to" class="block">
            <NCard class="theme-card-hover">
              <div class="flex items-center justify-between">
                <NStatistic :label="item.label">
                  {{ homeInfo[item.key] ?? '-' }}
                </NStatistic>
                <span class="h-[52px] w-[52px] flex items-center justify-center rounded-2xl lt-sm:hidden" :class="item.bg">
                  <span class="text-[26px]" :class="[item.icon, item.color]" />
                </span>
              </div>
            </NCard>
          </component>
        </NGi>
      </NGrid>

      <!-- 访问趋势: 数据源是 Redis 里按天的计数, 只保留 30 天 -->
      <NCard class="mt-4" size="small" title="访问趋势">
        <template #header-extra>
          <span class="text-subtle text-sm">近 {{ viewTrend.length }} 天共 {{ trendTotal }} 次</span>
        </template>
        <NEmpty v-if="!trendTotal" class="py-6" description="最近还没有访问记录" />
        <!-- items-end: 柱子从底部往上长 -->
        <div v-else class="h-[140px] flex items-end gap-1">
          <div
            v-for="day of viewTrend" :key="day.date"
            class="h-full flex flex-1 flex-col items-center justify-end gap-1"
            :title="`${day.date} · ${day.count} 次`"
          >
            <span class="text-subtle text-xs">{{ day.count || '' }}</span>
            <!-- 0 的那天也留一条 2% 的底, 否则横轴上会缺一格, 看着像日期断了 -->
            <div
              class="w-full rounded-t bg-primary transition-300 hover:bg-primary/80"
              :style="{ height: `${Math.max(2, Math.round((day.count ?? 0) / maxTrendCount * 100))}%` }"
            />
            <span class="text-subtle whitespace-nowrap text-xs">{{ day.date.slice(5) }}</span>
          </div>
        </div>
      </NCard>

      <!-- 待处理 + 最新文章 -->
      <NGrid class="mt-4" x-gap="12" y-gap="12" cols="1 l:24" responsive="screen">
        <NGi :span="8">
          <NCard title="待处理" size="small" class="h-full">
            <div class="space-y-1">
              <RouterLink
                v-for="item of todoItems" :key="item.label"
                :to="item.query ? { path: item.path, query: item.query } : item.path"
                class="flex items-center justify-between rounded px-2 py-2 transition-300 hover:bg-primary/8"
              >
                <span class="text-sm">{{ item.label }}</span>
                <NSkeleton v-if="loading" :width="24" text />
                <!-- 0 的时候压暗, 有待办才醒目 -->
                <span
                  v-else class="text-lg font-bold"
                  :class="item.value ? 'text-warning' : 'op-40'"
                >
                  {{ item.value }}
                </span>
              </RouterLink>
            </div>
          </NCard>
        </NGi>

        <NGi :span="16">
          <NCard title="最新文章" size="small" class="h-full">
            <template #header-extra>
              <RouterLink to="/article/list" class="text-subtle text-sm hover:text-primary">
                全部
              </RouterLink>
            </template>
            <NSkeleton v-if="loading" :repeat="5" text class="my-2" />
            <NEmpty v-else-if="!latestArticles.length" class="py-6" description="还没有文章" />
            <div v-else class="space-y-1">
              <RouterLink
                v-for="article of latestArticles" :key="article.id"
                :to="`/article/write/${article.id}`"
                class="flex items-center gap-3 rounded px-2 py-2 transition-300 hover:bg-primary/8"
              >
                <span class="flex-1 truncate text-sm">{{ article.title }}</span>
                <NTag v-if="article.category" size="small" :bordered="false">
                  {{ article.category.name }}
                </NTag>
                <NTag size="small" :bordered="false" :type="(STATUS_MAP[article.status] || {}).type">
                  {{ (STATUS_MAP[article.status] || {}).text || '未知' }}
                </NTag>
                <span class="text-subtle w-[80px] text-right text-xs">
                  {{ formatDate(article.created_at) }}
                </span>
              </RouterLink>
            </div>
          </NCard>
        </NGi>
      </NGrid>

      <!-- 分类分布 + 访客地域 + 最近登录 -->
      <NGrid class="mt-4" x-gap="12" y-gap="12" cols="1 l:3" responsive="screen">
        <NGi>
          <NCard title="分类分布" size="small" class="h-full">
            <template #header-extra>
              <RouterLink to="/article/category" class="text-subtle text-sm hover:text-primary">
                全部
              </RouterLink>
            </template>
            <NSkeleton v-if="loading" :repeat="4" text class="my-2" />
            <NEmpty v-else-if="!categoryStat.length" class="py-6" description="还没有分类" />
            <div v-else class="space-y-3">
              <div v-for="c of categoryStat" :key="c.id">
                <div class="mb-1 flex justify-between text-sm">
                  <span class="truncate">{{ c.name }}</span>
                  <span class="text-subtle">{{ c.article_count ?? 0 }} 篇</span>
                </div>
                <!-- 按最大值归一化, 不是按总数: 分类多的时候按总数算每条都是细线 -->
                <NProgress
                  type="line" :height="6" :border-radius="3"
                  :percentage="Math.round((c.article_count ?? 0) / maxCategoryCount * 100)"
                  :show-indicator="false"
                  :aria-label="`${c.name} 文章数占比`"
                />
              </div>
            </div>
          </NCard>
        </NGi>

        <NGi>
          <NCard title="访客地域" size="small" class="h-full">
            <template #header-extra>
              <span class="text-subtle text-sm">按独立访客数</span>
            </template>
            <NSkeleton v-if="loading" :repeat="4" text class="my-2" />
            <!-- 取不到 IP 归属时会记成「未知」, 一条都没有说明还没人访问过 -->
            <NEmpty v-else-if="!visitorArea.length" class="py-6" description="还没有访客记录" />
            <div v-else class="space-y-3">
              <div v-for="item of visitorArea" :key="item.area">
                <div class="mb-1 flex justify-between text-sm">
                  <span class="truncate">{{ item.area }}</span>
                  <span class="text-subtle">{{ item.count }} 人</span>
                </div>
                <NProgress
                  type="line" :height="6" :border-radius="3"
                  :percentage="Math.round((item.count ?? 0) / maxAreaCount * 100)"
                  :show-indicator="false"
                  :aria-label="`${item.area} 访问占比`"
                />
              </div>
            </div>
          </NCard>
        </NGi>

        <NGi>
          <NCard title="最近登录" size="small" class="h-full">
            <template #header-extra>
              <RouterLink to="/log/login" class="text-subtle text-sm hover:text-primary">
                全部
              </RouterLink>
            </template>
            <NSkeleton v-if="loading" :repeat="5" text class="my-2" />
            <NEmpty v-else-if="!loginLogs.length" class="py-6" description="还没有登录记录" />
            <div v-else class="space-y-1">
              <div
                v-for="log of loginLogs" :key="log.id"
                class="flex items-center gap-2 px-2 py-1.5 text-sm"
              >
                <span class="w-[70px] truncate">{{ log.nickname || log.username || '未知' }}</span>
                <span class="text-subtle flex-1 truncate text-xs">{{ log.ip_address }} · {{ log.ip_source || '未知' }}</span>
                <NTag size="small" :bordered="false" :type="log.status === 1 ? 'success' : 'error'">
                  {{ log.status === 1 ? '成功' : '失败' }}
                </NTag>
                <span class="text-subtle w-[125px] text-right text-xs">
                  {{ formatDate(log.created_at, 'MM-DD HH:mm:ss') }}
                </span>
              </div>
            </div>
          </NCard>
        </NGi>
      </NGrid>
    </div>
  </AppPage>
</template>
