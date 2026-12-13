<script setup>
import dayjs from 'dayjs'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'

import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
// 分页
import ULoading from '@/components/ui/ULoading.vue'

import { capabilities } from '@/data'
import { useAppStore, useUserStore } from '@/store'

import { avatarUrl } from '@/utils'
import { copyText } from '@/utils/clipboard'
import { safeUrl } from '@/utils/html'
import { latestOnly } from '@/utils/latest'
import { scrollBehavior } from '@/utils/motion'
import { relativeTime } from '@/utils/relative-time'
import { sanitizeHtml } from '@/utils/sanitize'
import CommentField from './CommentField.vue'
// 评论 / 回复 框
import Paging from './Paging.vue'

const { type } = defineProps({
  // 评论类型: 1-文章, 2-友链, 3-说说
  type: Number,
})

// 评论总数只算顶级评论, 和分页 total 同一口径; 页头的「评论数」用它同步,
// 否则发完评论评论区已经变了, 页头还是进页面时的那份快照
const emit = defineEmits(['countChange'])

const [userStore, appStore] = [useUserStore(), useAppStore()]

const route = useRoute()
const router = useRouter()

// url 中存在 id 参数则为 topic_id, 否则为 0
const topicId = +(route.params.id ?? 0)
// 站内通知点进来时带 ?comment=xxx, 要翻到那条评论并高亮
const targetCommentId = +(route.query.comment ?? 0)

// 加载评论
const commentList = ref([]) // 评论列表 (分页加载)
const commentCount = ref(0) // 评论总数量
const listLoading = ref(false) // 列表加载状态
// 首屏失败要和「真的没有评论」分开: 否则接口挂了会显示「暂无评论，来发评论吧~」
const loadError = ref(false)
// 「加载更多」失败只影响追加那一段: 已有评论保留, 在按钮位置给出重试
const loadMoreError = ref(false)
const highlightId = ref(0) // 通知定位到的评论, 高亮几秒后自动褪去
const params = reactive({ type, page_size: 10, page_num: 1, topic_id: topicId }) // 加载评论的参数
// 回复列表每页条数, 要和后端定位接口算页码时用的值一致
const REPLY_PAGE_SIZE = 5

// 延时定时器: 卸载时清掉, 否则会在组件销毁后改状态
let highlightTimer = null
onUnmounted(() => {
  clearTimeout(highlightTimer)
})

// 只认最新一次加载: 「加载更多」还没回来时提交了评论 (reloadComments 回到第一页),
// 旧的那页晚到会被追加到新列表后面, 页码也会多加一次
const latest = latestOnly()

// 返回是否真的加载成功: 通知定位要据此停止, 否则接口一直失败时会
// 对同一页重试 10 次, 每次都弹一条错误提示
async function getComments() {
  const isLatest = latest()
  const pageNum = params.page_num
  const isFirstPage = pageNum === 1
  if (isFirstPage) {
    loadError.value = false
    loadMoreError.value = false
  }
  listLoading.value = true
  try {
    // 以前这里人为等 0.8s 再显示, 首屏和发完评论后的刷新都白白慢了一截
    const resp = await api.getComments({ ...params, page_num: pageNum })
    if (!isLatest()) {
      return false
    }
    const list = resp.data?.page_data ?? []
    pageNum === 1
      ? commentList.value = list
      : commentList.value.push(...list)
    commentCount.value = resp.data?.total ?? 0
    emit('countChange', commentCount.value)
    params.page_num = pageNum + 1
    loadMoreError.value = false
    return true
  }
  catch (err) {
    console.error(err)
    // 翻页失败保留已有评论, 让「点击加载更多」还能再试; 首屏失败才整块换成失败提示
    if (isLatest()) {
      if (isFirstPage) {
        loadError.value = true
      }
      else {
        loadMoreError.value = true
      }
    }
    return false
  }
  finally {
    // 不复位 listLoading 的话, "点击加载更多" (v-if="!listLoading") 会永久消失
    if (isLatest()) {
      listLoading.value = false
    }
  }
}

// 这条评论(或某条回复)是否已经加载出来了
function isLoaded(id) {
  return commentList.value.some(
    c => c.id === id || (c.reply_list ?? []).some(r => r.id === id),
  )
}

/*
定位到通知里那条评论: 后端能算出它在顶级评论的第几页, 直接拉那一页

逐页翻的话, 评论在第一百页就要等九十九个来回; 定位接口不可用 / 页码
因为并发新增漂移时, 才退回逐页翻。翻页上限防的是 id 对不上的情况
(评论被删、或者手改 url), 否则会一直翻到底。
找不到就静默放弃, 停在文章页顶部, 不比原来更差。
*/
let locateToken = 0

// 一次最多补多少页: 和逐页兜底的上限一致, 目标在极深页时不能
// 一次并发几十个请求把后端打满, 超过上限就按原来的行为放弃
const MAX_LOCATE_PAGES = 10

// 把 [当前下一页, targetPage] 一次性并发拉齐: 逐页翻要等 N 个来回
async function loadCommentPagesUntil(targetPage, token) {
  const start = params.page_num
  if (targetPage < start) {
    return true
  }
  const isLatest = latest()
  const pages = []
  const end = Math.min(targetPage, start + MAX_LOCATE_PAGES - 1)
  for (let p = start; p <= end; p++) {
    pages.push(p)
  }
  try {
    const results = await Promise.all(pages.map(p => api.getComments({ ...params, page_num: p })))
    // 途中有人发评论触发刷新 / 又点了别的通知: 这批响应已经过时
    if (!isLatest() || token !== locateToken) {
      return false
    }
    results.forEach((resp) => {
      commentList.value.push(...(resp.data?.page_data ?? []))
      commentCount.value = resp.data?.total ?? commentCount.value
    })
    params.page_num = end + 1
    emit('countChange', commentCount.value)
    return true
  }
  catch (err) {
    console.error(err)
    return false
  }
}

async function locateComment(id) {
  const token = ++locateToken
  let locate = null
  if (!isLoaded(id)) {
    try {
      const resp = await api.locateComment(id, {
        page_size: REPLY_PAGE_SIZE,
        // 和后端算页码时用的顶级评论每页条数保持一致
        top_page_size: params.page_size,
      })
      locate = resp?.data ?? null
    }
    catch (err) {
      console.error(err)
    }
    if (token !== locateToken) {
      return
    }
    // 直接拉到目标所在的顶级评论页
    if (!isLoaded(id) && locate?.top_page_num > 0) {
      if (!await loadCommentPagesUntil(locate.top_page_num, token)) {
        // 并发拉页失败: 退回逐页翻, 别让目标因为一次网络抖动就定位不了
        locate = null
      }
    }
    if (token !== locateToken) {
      return
    }
  }
  // 定位接口没给出页码 (老后端 / 请求失败): 保留原来的逐页翻兜底
  if (!isLoaded(id) && !locate) {
    for (let i = 0; i < 10; i++) {
      if (isLoaded(id) || commentList.value.length >= commentCount.value) {
        break
      }
      // 加载失败就别再翻下一页了: 页码没变, 继续循环只会对同一页
      // 连发 10 次请求, 每次失败都弹一条错误提示; 交给评论区的重试入口
      const ok = await getComments()
      if (!ok) {
        break
      }
    }
  }
  if (token !== locateToken) {
    return
  }
  if (!isLoaded(id)) {
    await expandReplyForTarget(id, locate)
  }
  if (token !== locateToken) {
    return
  }

  await nextTick()
  const el = document.getElementById(`comment-${id}`)
  if (!el) {
    return
  }
  el.scrollIntoView({ behavior: scrollBehavior(), block: 'center' })
  highlightId.value = id
  // 先清掉上一条评论的计时器: 否则 4 秒内连续定位时, 旧计时器到点会把
  // 新目标的高亮提前取消; 旧计时器还会漏在卸载清理之外
  clearTimeout(highlightTimer)
  // 4s: 平滑滚动本身要花掉一点时间, 太短的话滚到位高亮就快没了
  highlightTimer = setTimeout(() => (highlightId.value = 0), 4000)
}

onMounted(async () => {
  await getComments()
  if (targetCommentId) {
    await locateComment(targetCommentId)
  }
})

/*
已经在这篇文章页上时再点通知, 只有 query 变了

App.vue 的 <RouterView :key="route.path"> 不含 query, 所以路径相同这一跳不会重建组件,
onMounted 不会再跑一次 —— 得靠 watch 补上, 否则表现就是"点了没反应"。
*/
watch(() => route.query.comment, (val) => {
  const id = +(val ?? 0)
  if (id) {
    locateComment(id)
  }
})

// 评论的永久链接: 地址上带 ?comment=id, 打开后评论组件会翻到那条并高亮
function commentLink(id) {
  // 走 router.resolve: 演示站的 hash 路由和子路径部署都能拼出可用地址
  const href = router.resolve({
    path: route.path,
    query: { ...route.query, comment: String(id) },
    hash: route.hash,
  }).href
  return new URL(href, window.location.href).toString()
}

async function copyCommentLink(id) {
  try {
    await copyText(commentLink(id))
    window.$message?.success('评论链接已复制')
  }
  catch (err) {
    console.error(err)
    // 非 https 或没给剪贴板权限时 clipboard 不可用, 提示手动复制
    window.$message?.info('请复制浏览器地址栏的链接')
  }
}

// 回复相关的状态一律按评论 id 记, 不再按 v-for 下标访问模板 ref:
// Vue 不保证模板 ref 数组的顺序与源数组一致, 新增评论后刷新列表就会点到别人的回复框
// (原来靠 watch commentList + nextTick 整体重建列表来打补丁, 现在不需要了)
const activeReply = ref(null) // 当前打开的回复框 { commentId, nickname, replyUserId, parentId }
const expandedIds = reactive(new Set()) // 已经点过"查看更多回复"的评论 id
const replyPages = reactive({}) // 评论 id -> 回复列表当前页

/*
通知指向的回复不在顶级评论预带的 3 条回复里时, 光翻顶级评论页是找不到的

问后端这条回复挂在哪个顶级评论下、按 id 倒序在第几页, 再把那一页展开。
父评论本身可能在后几页顶级评论里, 找不到时先跟着翻, 上限和上面一样。
找不到父评论 / 页码已经因为并发新增漂移时安静放弃, 不比现在更差。
*/
async function expandReplyForTarget(id, locate = null) {
  let loc = locate
  if (!loc) {
    try {
      const resp = await api.locateComment(id, { page_size: REPLY_PAGE_SIZE })
      loc = resp?.data
    }
    catch (err) {
      console.error(err)
      return false
    }
  }
  if (!loc?.parent_id) {
    return false
  }

  for (let i = 0; i < 10; i++) {
    if (commentList.value.some(c => c.id === loc.parent_id)
      || commentList.value.length >= commentCount.value) {
      break
    }
    const ok = await getComments()
    if (!ok) {
      break
    }
  }

  const parent = commentList.value.find(c => c.id === loc.parent_id)
  if (!parent) {
    return false
  }

  const page = Math.max(1, loc.page_num || 1)
  try {
    const { data } = await api.getCommentReplies(parent.id, {
      page_size: REPLY_PAGE_SIZE,
      page_num: page,
    })
    // 算好页码到取回之间又有人回复时目标会挪到下一页: 这一页没有就别硬猜
    if (!(data ?? []).some(r => r.id === id)) {
      return false
    }
    parent.reply_list = data
    replyPages[parent.id] = page
    expandedIds.add(parent.id)
    return true
  }
  catch (err) {
    console.error(err)
    return false
  }
}

// 回复评论: target 可能是评论本身, 也可能是某条回复
let replyTrigger = null
function replyComment(comment, target) {
  // 记下点的是哪个「回复」按钮: 取消 / 提交后焦点回到它, 不留在被卸载的输入框上
  replyTrigger = document.activeElement
  activeReply.value = {
    commentId: comment.id,
    // 原来取的是 obj.nickname, 而接口返回的昵称在 user.info.nickname 下,
    // 所以回复框一直拿不到昵称, 既没有 "回复 @xxx" 提示也没有取消按钮
    nickname: target.user?.info?.nickname ?? '',
    replyUserId: target.user_id,
    parentId: comment.id,
  }
}

function closeReply() {
  activeReply.value = null
  if (replyTrigger?.isConnected) {
    replyTrigger.focus()
  }
  replyTrigger = null
}

// 每条评论的回复各自只认最新一次请求: 连点回复页码时, 慢回来的旧页不能盖掉新页
const replyLatest = new Map()
function latestReply(commentId) {
  if (!replyLatest.has(commentId)) {
    replyLatest.set(commentId, latestOnly())
  }
  return replyLatest.get(commentId)()
}

// 回复的加载 / 失败状态按评论 id 记: 失败只在 console 里时, 点「点击查看」毫无反应
const replyLoading = reactive(new Set())
const replyError = reactive(new Set())
// 翻页失败时记下想去的页码, 重试还是去那一页, 而不是退回当前页
const replyRetryPages = reactive({})

// 重新加载评论(提交评论以后)
function reloadComments() {
  params.page_num = 1 // 页数重置
  // 刷新后的列表只带 3 条回复预览, 旧的展开状态和页码属于上一份列表:
  // 不清掉会出现「已展开」但只剩 3 条、又没有「点击查看」入口的评论
  expandedIds.clear()
  replyLoading.clear()
  replyError.clear()
  for (const id of Object.keys(replyPages)) {
    delete replyPages[id]
  }
  for (const id of Object.keys(replyRetryPages)) {
    delete replyRetryPages[id]
  }
  // 作废所有在途的回复请求: 它们持有的是刷新前那批 comment 对象, 晚回来
  // 会把新列表里同 id 的评论标成「已展开」(reply_list 却还是 3 条预览),
  // 而「点击查看」入口被 expandedIds 藏掉, 多出来的回复就没有入口了
  for (const latest of replyLatest.values()) {
    latest()
  }
  getComments()
}

// 提交回复后重新加载这条评论的回复失败, 也可以从这里重试
function retryReplies(comment) {
  if (expandedIds.has(comment.id)) {
    return changeReplyCurrent(comment, replyRetryPages[comment.id] ?? replyPages[comment.id] ?? 1)
  }
  return checkReplies(comment)
}

// 提交回复后, 重新加载该评论的回复
// created: 刚发的回复; 需要审核时前端列表里拿不到它, 回复数也不能 +1
async function reloadReplies(comment, created) {
  const isLatest = latestReply(comment.id)
  replyLoading.add(comment.id)
  replyError.delete(comment.id)
  try {
    const { data } = await api.getCommentReplies(
      comment.id,
      { page_size: REPLY_PAGE_SIZE, page_num: replyPages[comment.id] ?? 1 },
    )
    if (!isLatest()) {
      return
    }
    // * 局部更新某个评论的回复
    comment.reply_list = data
    if (!created || created.is_review !== false) {
      comment.reply_count++ // 数量 + 1
    }
    expandedIds.add(comment.id)
  }
  catch (err) {
    console.error(err)
    if (isLatest()) {
      replyError.add(comment.id)
    }
  }
  finally {
    if (isLatest()) {
      replyLoading.delete(comment.id)
    }
  }
}

// "点击查看" 显示更多回复
async function checkReplies(comment) {
  if (replyLoading.has(comment.id)) {
    return
  }
  const isLatest = latestReply(comment.id)
  replyLoading.add(comment.id)
  replyError.delete(comment.id)
  try {
    // 查第一页 (5 条数据)
    const { data } = await api.getCommentReplies(comment.id, { page_num: 1, page_size: REPLY_PAGE_SIZE })
    if (!isLatest()) {
      return
    }
    comment.reply_list = data
    replyPages[comment.id] = 1
    expandedIds.add(comment.id)
  }
  catch (err) {
    console.error(err)
    if (isLatest()) {
      replyError.add(comment.id)
    }
  }
  finally {
    if (isLatest()) {
      replyLoading.delete(comment.id)
    }
  }
}

// 修改回复分页中当前页数
// 连续点页码时不能像「点击查看」那样直接丢掉后一次: 用户想去的是新页,
// 两次请求都发出去, 由 latestReply 保证慢回来的旧页不覆盖新页
async function changeReplyCurrent(comment, pageNum) {
  const isLatest = latestReply(comment.id)
  replyLoading.add(comment.id)
  replyError.delete(comment.id)
  replyRetryPages[comment.id] = pageNum
  try {
    const { data } = await api.getCommentReplies(comment.id, { page_num: pageNum, page_size: REPLY_PAGE_SIZE })
    if (!isLatest()) {
      return
    }
    comment.reply_list = data
    replyPages[comment.id] = pageNum
    delete replyRetryPages[comment.id]
  }
  catch (err) {
    console.error(err)
    if (isLatest()) {
      replyError.add(comment.id)
    }
  }
  finally {
    if (isLatest()) {
      replyLoading.delete(comment.id)
    }
  }
}

// 正在请求中的评论 id: 点赞接口是「切换」语义, 连点两下会发两次请求,
// 后端点了又取消, 前端却按两次计数, 数字和高亮都对不上。
// 用响应式 Set 才能让模板把在途按钮置灰
const likePending = reactive(new Set())

async function likeComment(comment) {
  // 判断是否登录: 刷新后资料可能还没回来, 不能按 userId 判断。
  // 登录成功后自动把这条评论的点赞补上
  if (!userStore.loggedIn) {
    appStore.setAfterLogin(() => likeComment(comment))
    appStore.setLoginFlag(true)
    return
  }
  if (likePending.has(comment.id)) {
    return
  }
  likePending.add(comment.id)
  // 请求在途时退出登录 / token 过期: 响应回来时账号已经换了, 本地状态不能再改。
  // 用登录代际而不是 userId: 资料还没回来时 userId 是 '', 会误判成换账号
  const epoch = userStore.authEpoch

  try {
    await api.saveLikeComment(comment.id)
    if (epoch !== userStore.authEpoch || !userStore.loggedIn) {
      return
    }
    // 判断是否点赞
    if (userStore.commentLikeSet.includes(comment.id)) {
      comment.like_count--
      window.$message?.info('已取消')
    }
    else {
      comment.like_count++
      window.$message?.success('已点赞')
    }
    // 维护全局状态中的点赞 Set
    userStore.commentLike(comment.id)
  }
  catch (err) {
    console.error(err)
  }
  finally {
    likePending.delete(comment.id)
  }
}

// 判断当前用户是否点赞过该评论
const isLike = computed(() => id => userStore.commentLikeSet.includes(id))
</script>

<template>
  <!-- 静态站没有评论后端: 整块不渲染, 不给一个发不出去的评论框 -->
  <div v-if="capabilities.comment">
    <p class="flex items-center text-xl font-bold">
      <span class="i-fa:comments mr-3 text-primary" /> 评论
    </p>
    <!-- 评论框 -->
    <CommentField
      :show="true"
      :type="type"
      :topic-id="topicId"
      @after-submit="reloadComments"
    />
    <!-- 首屏加载失败: 和「真的没有评论」分开, 给一个重试入口 -->
    <LoadFailed v-if="loadError" class="mt-8" title="评论没加载出来" @retry="reloadComments" />
    <!-- 评论详情 -->
    <div v-else-if="commentCount">
      <!-- 评论数量 -->
      <p class="mb-4 mt-7 flex items-center text-xl font-bold">
        <span> {{ commentCount }} 评论 </span>
        <button
          type="button"
          class="i-uiw:reload ml-4 cursor-pointer text-base"
          :class="listLoading ? 'animate-spin' : ''"
          aria-label="刷新评论"
          @click="reloadComments"
        />
      </p>
      <!-- 评论列表 -->
      <div
        v-for="(comment, idx) of commentList" :id="`comment-${comment.id}`"
        :key="comment.id"
        class="my-1 flex scroll-mt-24 rounded-lg p-1 transition-300"
        :class="highlightId === comment.id ? 'bg-primary/8 ring-2 ring-primary/40' : ''"
      >
        <img :src="avatarUrl(comment.user?.info?.avatar)" :alt="`${comment.user?.info?.nickname ?? '用户'}的头像`" class="h-[40px] w-[40px] shrink-0 rounded-full bg-surface-soft object-cover duration-600 hover:rotate-360" loading="lazy">
        <div class="ml-3 min-w-0 flex flex-1 flex-col">
          <!-- 评论人名称: 根据是否有 website 显示不同效果 -->
          <div>
            <span v-if="!safeUrl(comment.user?.info?.website)" class="text-sm">
              {{ comment.user?.info?.nickname }}
            </span>
            <a v-else :href="safeUrl(comment.user?.info?.website)" target="_blank" rel="noopener noreferrer" class="text-primary font-500 transition-300">
              {{ comment.user?.info?.nickname }}
            </a>
            <span v-if="comment.is_blogger" class="ml-2 inline-block rounded-full bg-accent px-2 py-0.5 text-xs text-on-accent" data-blogger-badge>
              博主
            </span>
          </div>
          <!-- 楼层 + 时间 + 点赞 + 回复按钮 -->
          <div class="flex justify-between text-sm">
            <div class="flex items-center gap-2 py-1 color-muted">
              <span> {{ commentCount - idx }}楼 </span>
              <!-- 一周内显示相对时间, 悬停看完整时间; 更早的直接显示日期 -->
              <span :title="dayjs(comment.created_at).format('YYYY-MM-DD HH:mm')">
                {{ relativeTime(comment.created_at) || dayjs(comment.created_at).format('YYYY-MM-DD') }}
              </span>
              <button
                type="button"
                class="i-mdi:thumb-up cursor-pointer disabled:cursor-not-allowed hover-bg-red disabled:opacity-50"
                :class="isLike(comment.id) ? 'bg-red' : ''"
                :disabled="likePending.has(comment.id)"
                :aria-label="isLike(comment.id) ? '取消点赞' : '点赞'"
                :aria-pressed="isLike(comment.id) ? 'true' : 'false'"
                :aria-busy="likePending.has(comment.id)"
                @click="likeComment(comment)"
              />
              <span v-show="comment.like_count"> {{ comment.like_count }} </span>
            </div>
            <div class="flex items-center gap-3">
              <button type="button" class="text-sm color-muted transition-opacity hover:text-main hover:opacity-80" @click="copyCommentLink(comment.id)">
                复制链接
              </button>
              <button class="text-primary transition-opacity hover:opacity-80" data-action="reply" @click="replyComment(comment, comment)">
                回复
              </button>
            </div>
          </div>
          <!-- 评论内容 -->
          <div class="my-1" v-html="sanitizeHtml(comment.content)" />
          <!-- 评论回复 start -->
          <div
            v-for="reply of comment.reply_list" :id="`comment-${reply.id}`"
            :key="reply.id"
            class="mt-2 flex scroll-mt-24 rounded-lg p-1 transition-300"
            :class="highlightId === reply.id ? 'bg-primary/8 ring-2 ring-primary/40' : ''"
          >
            <img :src="avatarUrl(reply.user?.info?.avatar)" :alt="`${reply.user?.info?.nickname ?? '用户'}的头像`" class="h-[40px] w-[40px] shrink-0 rounded-full bg-surface-soft object-cover duration-600 hover:rotate-360" loading="lazy">
            <div class="ml-2 min-w-0 flex flex-1 flex-col">
              <!-- 回复人名称 -->
              <div>
                <!-- 根据是否有 website 显示不同效果 -->
                <span v-if="!safeUrl(reply.user?.info?.website)" class="text-sm">
                  {{ reply.user?.info.nickname }}
                </span>
                <a v-else :href="safeUrl(reply.user?.info?.website)" target="_blank" rel="noopener noreferrer" class="text-primary font-500 transition-300">
                  {{ reply.user?.info.nickname }}
                </a>
                <span v-if="reply.is_blogger" class="ml-2 inline-block rounded-full bg-accent px-2 py-0.5 text-xs text-on-accent" data-blogger-badge>
                  博主
                </span>
              </div>
              <!-- 时间 + 点赞 + 回复按钮 -->
              <div class="flex justify-between text-sm">
                <div class="flex items-center gap-2 py-1 color-muted">
                  <span :title="dayjs(reply.created_at).format('YYYY-MM-DD HH:mm')">
                    {{ relativeTime(reply.created_at) || dayjs(reply.created_at).format('YYYY-MM-DD') }}
                  </span>
                  <button
                    type="button"
                    class="i-mdi:thumb-up cursor-pointer disabled:cursor-not-allowed hover-bg-red disabled:opacity-50"
                    :class="isLike(reply.id) ? 'bg-red' : ''"
                    :disabled="likePending.has(reply.id)"
                    :aria-label="isLike(reply.id) ? '取消点赞' : '点赞'"
                    :aria-pressed="isLike(reply.id) ? 'true' : 'false'"
                    :aria-busy="likePending.has(reply.id)"
                    @click="likeComment(reply)"
                  />
                  <span v-show="reply.like_count"> {{ reply.like_count }} </span>
                </div>
                <div class="flex items-center gap-3">
                  <button type="button" class="text-sm color-muted transition-opacity hover:text-main hover:opacity-80" @click="copyCommentLink(reply.id)">
                    复制链接
                  </button>
                  <button class="text-primary transition-opacity hover:opacity-80" data-action="reply" @click="replyComment(comment, reply)">
                    回复
                  </button>
                </div>
              </div>
              <!-- 回复内容 -->
              <div>
                <!-- "@名称" 是被回复者(reply_user), 不是回复者自己;
                     回复自己 / 直接回复顶级评论(reply_user_id 为空)时不显示 -->
                <template v-if="reply.reply_user_id && reply.reply_user_id !== reply.user_id">
                  <a v-if="safeUrl(reply.reply_user?.info?.website)" :href="safeUrl(reply.reply_user?.info?.website)" target="_blank" rel="noopener noreferrer" class="text-primary">
                    @{{ reply.reply_user?.info?.nickname }}
                  </a>
                  <span v-else>
                    @{{ reply.reply_user?.info?.nickname }}
                  </span>，
                </template>
                <span class="my-3" v-html="sanitizeHtml(reply.content)" />
              </div>
            </div>
          </div>
          <!-- 评论回复 end -->

          <!-- 回复数量 -->
          <div
            v-show="comment.reply_count > 3 && !expandedIds.has(comment.id)"
            class="mt-4 text-[13px] color-muted"
          >
            共 <b> {{ comment.reply_count }} </b>  条回复
            <button
              class="text-primary"
              data-action="check-replies"
              :disabled="replyLoading.has(comment.id)"
              @click="checkReplies(comment)"
            >
              {{ replyLoading.has(comment.id) ? '，加载中…' : '，点击查看' }}
            </button>
          </div>
          <!-- 回复分页: 展开后且回复超过 5 条才有分页 -->
          <Paging
            v-if="expandedIds.has(comment.id) && comment.reply_count > 5"
            :page-total="Math.ceil(comment.reply_count / 5)"
            :current="replyPages[comment.id] ?? 1"
            @change-current="page => changeReplyCurrent(comment, page)"
          />
          <!-- 回复加载中 / 失败: 以前失败只在 console 里, 点了没有任何反应 -->
          <div
            v-if="replyLoading.has(comment.id) && expandedIds.has(comment.id)"
            class="mt-2 text-[13px] color-muted"
            role="status"
          >
            回复加载中…
          </div>
          <div v-if="!replyLoading.has(comment.id) && replyError.has(comment.id)" class="mt-2 text-[13px]" role="status">
            <span class="color-muted">回复没加载出来，</span>
            <button
              type="button"
              class="text-primary"
              data-action="retry-replies"
              @click="retryReplies(comment)"
            >
              点此重试
            </button>
          </div>
          <!-- 回复框: 同一时刻只打开一个 -->
          <CommentField
            v-if="activeReply?.commentId === comment.id"
            :show="true"
            :type="type"
            :topic-id="topicId"
            :nickname="activeReply.nickname"
            :reply-user-id="activeReply.replyUserId"
            :parent-id="activeReply.parentId"
            autofocus
            @cancel="closeReply"
            @after-submit="created => reloadReplies(comment, created)"
          />
          <!-- 分隔线: 注意最后一个评论没有线 (比的是已加载条数, 不是总数) -->
          <div v-if="(idx + 1) !== commentList.length" class="my-2.5 h-0.5 bg-light-500" />
        </div>
      </div>
      <!-- 加载更多: 失败时保留已有评论, 按钮本身变成重试入口 -->
      <div class="m-4 f-c-c">
        <button
          v-if="loadMoreError && !listLoading"
          class="rounded-full px-4 py-1.5 text-sm text-primary transition-colors hover:bg-primary/8"
          @click="getComments"
        >
          加载失败，点此重试
        </button>
        <button
          v-else-if="commentCount > commentList.length && !listLoading"
          class="rounded-full px-4 py-1.5 text-sm text-primary transition-colors hover:bg-primary/8"
          @click="getComments"
        >
          点击加载更多...
        </button>
        <ULoading :show="listLoading" />
      </div>
    </div>
    <!-- 首屏请求还没回来: 不能直接显示「暂无评论」, 否则弱网下内容会突然冒出来 -->
    <div v-else-if="listLoading" class="mb-10 mt-30 text-center color-muted" role="status">
      评论加载中…
    </div>
    <!-- 没有评论的提示 -->
    <UEmpty
      v-else icon="i-mdi:comment-outline" title="暂无评论，来发评论吧~"
      compact class="mb-10 mt-10"
    />
  </div>
</template>
