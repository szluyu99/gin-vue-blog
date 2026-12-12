<script setup>
import dayjs from 'dayjs'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import UPagination from '@/components/ui/UPagination.vue'
import { clampPage, usePageQuery } from '@/composables/usePageQuery'
import { useAppStore, useNotificationStore, useUserStore } from '@/store'
import { avatarUrl, notificationActionText, notificationTarget } from '@/utils'
import { decodeHtml } from '@/utils/html'
import { latestOnly } from '@/utils/latest'
import { scrollBehavior } from '@/utils/motion'
import { relativeTime } from '@/utils/relative-time'

const router = useRouter()
const route = useRoute()
const appStore = useAppStore()
const userStore = useUserStore()
const notificationStore = useNotificationStore()

// 头部铃铛只放最近 10 条, 这一页才是全部, 所以自己分页而不是复用 store 里的列表
const PAGE_SIZE = 10
const loading = ref(true)
const loadError = ref(false)
const list = ref([])
const total = ref(0)
// 只看未读: 后端列表接口本来就有 is_read 过滤, 前台一直没暴露;
// 通知多的时候找没看过的要靠一条条扫。
// 筛选条件也写进地址栏: 点进一条通知再后退, 还停在原来的筛选下
const unreadOnly = ref(route.query.unread === '1')
// 类型筛选: reply 回复我的, comment 评论我的 (文章 / 说说)
const kind = ref(['reply', 'comment'].includes(route.query.kind) ? route.query.kind : '')
// 页码写进地址栏: 从通知点进文章再后退, 回到原来那一页, 而不是从头翻
const current = usePageQuery()
const pageCount = computed(() => Math.ceil(total.value / PAGE_SIZE))

// 通知按月日分组: 一页 10 条跨好几天时, 一条条看日期很难分清「今天」和「上周」
function dayLabel(at) {
  const day = dayjs(at).startOf('day')
  const diff = dayjs().startOf('day').diff(day, 'day')
  if (diff === 0) {
    return '今天'
  }
  if (diff === 1) {
    return '昨天'
  }
  return day.format('YYYY-MM-DD')
}

const dayGroups = computed(() => {
  const groups = []
  for (const item of list.value) {
    const key = dayjs(item.created_at).format('YYYY-MM-DD')
    let group = groups[groups.length - 1]
    if (!group || group.key !== key) {
      group = { key, label: dayLabel(item.created_at), items: [] }
      groups.push(group)
    }
    group.items.push(item)
  }
  return groups
})

// 空状态跟着筛选走: 通知都在但一条未读都没有时, 还写「还没有通知」会让人
// 以为消息丢了; 给出对应的说明和一个清除筛选的出口
const filtersActive = computed(() => unreadOnly.value || kind.value !== '')
const emptyState = computed(() => {
  if (unreadOnly.value) {
    return { title: '没有未读通知', description: '全部通知都已经读过了，关掉「只看未读」可以回看以前的消息' }
  }
  if (kind.value === 'reply') {
    return { title: '没有回复通知', description: '有人在评论里回复你时，会出现在这里' }
  }
  if (kind.value === 'comment') {
    return { title: '没有评论通知', description: '有人评论你的文章或说说时，会出现在这里' }
  }
  return { title: '还没有通知', description: '有人评论或回复你时，会出现在这里' }
})

// 把筛选写回地址栏; 顺手回到第 1 页
function syncFilterQuery() {
  const wasFirst = current.value === 1
  current.value = 1
  router.replace({
    query: {
      ...route.query,
      page: undefined,
      unread: unreadOnly.value ? '1' : undefined,
      kind: kind.value || undefined,
    },
  })
  if (wasFirst) {
    getNotifications()
  }
}

function clearFilters() {
  unreadOnly.value = false
  kind.value = ''
  syncFilterQuery()
}

function setKind(value) {
  if (value === kind.value) {
    return
  }
  kind.value = value
  syncFilterQuery()
}

function setUnread(value) {
  if (value === unreadOnly.value) {
    return
  }
  unreadOnly.value = value
  syncFilterQuery()
}

watch(current, () => {
  getNotifications()
  window.scrollTo({ behavior: scrollBehavior(), top: 0 })
})

// 浏览器前进 / 后退改了地址里的筛选时, 页面不重建, 靠地址把状态同步回来
watch(() => [route.query.unread, route.query.kind], ([unread, value]) => {
  const nextUnread = unread === '1'
  const nextKind = ['reply', 'comment'].includes(value) ? value : ''
  if (nextUnread === unreadOnly.value && nextKind === kind.value) {
    return
  }
  unreadOnly.value = nextUnread
  kind.value = nextKind
  const wasFirst = current.value === 1
  current.value = 1
  if (wasFirst) {
    getNotifications()
  }
})

// 快速翻页、或请求在途时退出登录, 都只认最后一次, 见 utils/latest.js
const latest = latestOnly()
// 首屏是否已经带着登录态拉过列表: 强刷时资料加载完成 (userId '' → 真实 id)
// 不是换账号, 不能清空列表、把页码打回第 1 页。请求所属的登录代际也要记下:
// 旧 cookie 失效被重置、重新登录后代际对不上, 那次结果不算数, 需要补拉
let loadedWithSession = false
let loadedEpoch = null
// 首屏那次请求是否真的成功了: 失败后资料才回来时要按当前页重试
let loadedOk = false

async function getNotifications() {
  const isLatest = latest()
  // 已登录但资料还没回来时 userId 是空的: 通知接口只认 cookie, 可以照常加载
  if (!userStore.loggedIn) {
    loading.value = false
    return
  }
  loading.value = true
  loadedWithSession = true
  loadedEpoch = userStore.authEpoch
  loadedOk = false
  // loadError 只在成功时清: 失败后点「重新加载」时继续显示失败提示和
  // 按钮加载态, 不让旧一页内容顶着新页码出现
  try {
    // is_read 不传表示全部; 传 false 才是只看未读
    const params = { page_num: current.value, page_size: PAGE_SIZE }
    if (unreadOnly.value) {
      params.is_read = false
    }
    if (kind.value) {
      params.kind = kind.value
    }
    const resp = await api.getNotifications(params)
    if (!isLatest()) {
      return
    }
    loadError.value = false
    loadedOk = true
    list.value = resp.data?.page_data ?? []
    total.value = resp.data?.total ?? 0
    // 通知被删到不够这一页时回到最后一页, 地址栏里的页码也跟着收回
    const last = clampPage(current.value, total.value, PAGE_SIZE)
    if (last !== current.value) {
      current.value = last
    }
  }
  catch (err) {
    console.error(err)
    if (isLatest()) {
      loadError.value = true
    }
  }
  finally {
    if (isLatest()) {
      loading.value = false
    }
  }
}

// 点一条: 立即跳到文章里的那条评论, 标已读放后台
async function open(item, event) {
  const target = notificationTarget(item)
  // 打开区域是 role=button 而不是 <a>, Ctrl / Cmd / Shift+点击仍按浏览器习惯新标签打开。
  // 要在点击事件里同步 window.open: 等标记已读的请求回来再开, 弹窗会被拦截
  const newTab = !!(event?.metaKey || event?.ctrlKey || event?.shiftKey)
  if (newTab && target) {
    // 走 router.resolve: 演示站的 hash 路由和子路径部署都要带上前缀
    window.open(router.resolve(target).href, '_blank', 'noopener,noreferrer')
  }
  if (!item.is_read) {
    // 不能等标记完再跳: read() 里还有一次取未读数, 弱网下点一条通知
    // 要等两次往返, 期间页面毫无反应. 标记失败也不影响跳转,
    // 下次刷新还是未读, 本地也就别置位
    notificationStore.read([item.id]).then((ok) => {
      if (ok) {
        item.is_read = true
      }
    })
  }
  if (newTab || !target) {
    return
  }
  router.push(target)
}

async function readAll() {
  const ok = await notificationStore.read()
  if (!ok) {
    return
  }
  for (const item of list.value) {
    item.is_read = true
  }
}

// 删除中: 同一条连点「删除」以前会发两次请求, 第二次是 404
const deleting = reactive(new Set())

// 头部下拉的「全部已读」只把 store 里那份名单标为已读, 这一页是独立的列表:
// 订阅成功次数, 否则页面上还留着一堆红点和一个还能按的「全部标为已读」
watch(() => notificationStore.readAllVersion, () => {
  for (const item of list.value) {
    item.is_read = true
  }
  // 只看未读时这些通知已经不属于当前筛选, 重新拉一次让它们从列表里消失
  if (unreadOnly.value) {
    getNotifications()
  }
})

// 删除一条: 列表、总数、头部铃铛里的那份列表一起更新
async function remove(item) {
  if (deleting.has(item.id)) {
    return
  }
  deleting.add(item.id)
  // 请求在途时退出 / 换账号: 响应回来不能再减新账号的总数, 也不能过滤新账号的列表
  const epoch = userStore.authEpoch
  try {
    await api.deleteNotifications([item.id])
    if (epoch !== userStore.authEpoch || !userStore.loggedIn) {
      return
    }
    list.value = list.value.filter(e => e.id !== item.id)
    total.value = Math.max(0, total.value - 1)
    notificationStore.list = notificationStore.list.filter(e => e.id !== item.id)
    if (!item.is_read) {
      await notificationStore.fetchUnreadCount()
    }
    // 删掉当前页最后一条时回到上一页; 否则重新拉当前页: 下一页的第一条会
    // 补上来, 页边界和后端一致 (只从本地列表去掉一条会让这一页少一条)
    if (!list.value.length && current.value > 1) {
      current.value -= 1
    }
    else {
      await getNotifications()
    }
  }
  catch (err) {
    console.error(err)
  }
  finally {
    deleting.delete(item.id)
  }
}

onMounted(getNotifications)

// 未登录时进这个页面: 直接弹登录框, 登录成功后再拉数据
watch(() => userStore.userId, (id, prevId) => {
  if (id) {
    // 强刷时资料才加载出来 ('' → 真实 id), 不是换账号: 首屏请求在途或已经
    // 带着同一代际的登录态拉成功, 就保持当前页, 不要把 ?page=N 冲掉。
    // 旧 cookie 被作废 / 重新登录后代际对不上, 或首屏请求失败, 按当前页补拉
    if (!prevId) {
      if (loadedWithSession && loadedEpoch === userStore.authEpoch && (loading.value || loadedOk)) {
        return
      }
      getNotifications()
      return
    }
    // 换账号后列表、总数、页码都属于上一个账号: 先清空并从第 1 页重拉,
    // 否则新账号的请求回来前会短暂显示上一个账号的通知, 页码也可能停在
    // 新账号没有的那一页
    list.value = []
    total.value = 0
    loadError.value = false
    const wasFirstPage = current.value === 1
    current.value = 1
    // 页码变了就交给 watch(current) 拉第 1 页; 本来就在第 1 页时它不会触发
    if (wasFirstPage) {
      getNotifications()
    }
  }
  else {
    // 退出登录: 让在途请求的结果失效, 旧账号的通知晚回来也不能再填进列表。
    // 同时清空页面数据: 重新登录时 userId 是从 '' 直接变成新 id, 不会走上面
    // 的「换账号」分支, 不清的话新账号请求回来前会继续显示旧账号的通知
    latest()
    loading.value = false
    loadedWithSession = false
    loadedOk = false
    list.value = []
    total.value = 0
    loadError.value = false
  }
}, { immediate: false })
</script>

<template>
  <BannerPage title="站内通知" label="message" :loading="loading && !list.length && !loadError" card>
    <template v-if="!userStore.loggedIn">
      <div class="py-10 text-center space-y-3">
        <p class="color-muted">
          登录后才能查看站内通知
        </p>
        <button class="btn-primary" @click="appStore.setLoginFlag(true)">
          去登录
        </button>
      </div>
    </template>
    <template v-else>
      <!-- 全部 / 未读: 通知多的时候不用一条条找没看过的 -->
      <div class="mb-4 flex items-center gap-2" role="group" aria-label="通知筛选">
        <button
          type="button"
          class="rounded-full px-3 py-1 text-sm transition-colors"
          :class="!unreadOnly ? 'bg-primary text-on-primary' : 'bg-surface-soft color-muted hover:text-main'"
          :aria-pressed="!unreadOnly"
          @click="setUnread(false)"
        >
          全部
        </button>
        <button
          type="button"
          class="rounded-full px-3 py-1 text-sm transition-colors"
          :class="unreadOnly ? 'bg-primary text-on-primary' : 'bg-surface-soft color-muted hover:text-main'"
          :aria-pressed="unreadOnly"
          @click="setUnread(true)"
        >
          未读
          <span v-if="notificationStore.unreadCount" class="ml-1 tabular-nums">{{ notificationStore.unreadCount }}</span>
        </button>
        <!-- 类型: 通知多的时候把「回复我的」和「评论我的」分开看 -->
        <label for="notify-kind" class="ml-auto text-sm color-muted">类型</label>
        <select
          id="notify-kind"
          :value="kind"
          class="border-0 rounded-full bg-surface px-3 py-1 text-sm text-main outline-none ring-1 ring-line ring-inset focus:ring-2 focus:ring-primary/60"
          @change="setKind($event.target.value)"
        >
          <option value="">
            全部类型
          </option>
          <option value="reply">
            回复我的
          </option>
          <option value="comment">
            评论我的
          </option>
        </select>
      </div>
      <!-- 0 条时下面已经是「还没有通知」, 上面再写「共 0 条通知」是重复 -->
      <div v-if="!loadError && total > 0" class="flex items-center justify-between pb-4">
        <p class="text-lg">
          共 {{ total }} 条通知
        </p>
        <button
          v-if="notificationStore.unreadCount"
          class="text-sm text-primary disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="notificationStore.reading" @click="readAll"
        >
          {{ notificationStore.reading ? '标记中…' : '全部标为已读' }}
        </button>
      </div>

      <LoadFailed v-if="loadError" :loading="loading" @retry="getNotifications" />
      <div v-else-if="list.length" class="space-y-4">
        <div v-for="group of dayGroups" :key="group.key" class="space-y-2">
          <p class="text-xs color-muted">
            {{ group.label }}
          </p>
          <!-- 卡片左边（头像 + 内容）是打开通知的按钮, 键盘能 Tab 到、回车 / 空格打开;
               「删除」不能被包在 role=button 里, 否则读屏会把一个按钮套进另一个按钮,
               axe 也会报 nested-interactive -->
          <div
            v-for="item of group.items" :key="item.id"
            class="theme-card theme-card-hover relative flex items-start gap-3 overflow-hidden p-3"
            :data-unread="!item.is_read ? 'true' : undefined"
          >
            <!-- 未读标记原来是「删除」旁边一个 2px 的圆点, 看起来像删除按钮上的红点;
               改成卡片左侧的强调色竖条, 扫一眼就能分出哪些还没读 -->
            <span
              v-if="!item.is_read"
              class="absolute inset-y-0 left-0 w-0.5 bg-accent"
              aria-hidden="true"
            />
            <div
              class="min-w-0 flex flex-1 cursor-pointer items-start gap-3"
              role="button"
              tabindex="0"
              :aria-label="`${item.from_nickname || '有人'}${notificationActionText(item.type)}的通知${item.is_read ? '' : '（未读）'}`"
              @click="open(item, $event)"
              @keydown.enter.prevent="open(item)"
              @keydown.space.prevent="open(item)"
            >
              <img
                :src="avatarUrl(item.from_avatar)" :alt="item.from_nickname"
                class="h-10 w-10 shrink-0 rounded-full bg-surface object-cover" loading="lazy"
              >
              <div class="min-w-0 flex-1">
                <p class="text-sm">
                  <span class="font-bold">{{ item.from_nickname || '有人' }}</span>
                  {{ notificationActionText(item.type) }}
                  <span
                    class="ml-1 whitespace-nowrap text-xs color-muted tabular-nums"
                    :title="dayjs(item.created_at).format('YYYY-MM-DD HH:mm')"
                  >
                    {{ relativeTime(item.created_at) || dayjs(item.created_at).format('YYYY-MM-DD HH:mm') }}
                  </span>
                </p>
                <p class="mt-1 text-sm color-muted">
                  {{ decodeHtml(item.content) }}
                </p>
                <p v-if="item.article_title" class="mt-1 truncate text-xs color-muted">
                  来自《{{ item.article_title }}》
                </p>
              </div>
            </div>
            <div class="mt-1 flex shrink-0 items-center gap-2">
              <button
                class="text-xs color-muted disabled:cursor-not-allowed hover:color-red disabled:opacity-60"
                :disabled="deleting.has(item.id)" @click="remove(item)"
              >
                {{ deleting.has(item.id) ? '删除中…' : '删除' }}
              </button>
            </div>
          </div>
        </div>
      </div>
      <UEmpty
        v-else-if="!loading && !loadError" data-empty="notifications"
        icon="i-mdi:bell-outline" :title="emptyState.title"
        :description="emptyState.description"
      >
        <button
          v-if="filtersActive"
          type="button"
          class="mt-3 rounded-full bg-surface-soft px-4 py-1.5 text-sm text-primary transition-colors hover:bg-primary hover:text-on-primary"
          @click="clearFilters"
        >
          清除筛选
        </button>
      </UEmpty>

      <div v-if="!loadError && pageCount > 1" class="mt-8 flex justify-center">
        <UPagination v-model:page="current" :page-count="pageCount" />
      </div>
    </template>
  </BannerPage>
</template>
