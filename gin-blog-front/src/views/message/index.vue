<script setup>
import { storeToRefs } from 'pinia'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import vueDanmaku from 'vue-danmaku'

import api from '@/api'
import BannerCover from '@/components/BannerCover.vue'
import UEmojiPicker from '@/components/ui/UEmojiPicker.vue'
import { capabilities } from '@/data'
import { useAppStore, useUserStore } from '@/store'
import { avatarUrl } from '@/utils'
import { decodeHtml } from '@/utils/html'
import { FIELD_LIMITS } from '@/utils/limits'

const userStore = useUserStore()
const { pageList } = storeToRefs(useAppStore())

// 留言草稿: 写到一半切走 / 刷新不该把内容弄丢; 和评论草稿一样存在本地
const DRAFT_KEY = 'blog-message-draft'
function loadDraft() {
  try {
    return localStorage.getItem(DRAFT_KEY) ?? ''
  }
  catch {
    return ''
  }
}
function saveDraft(value) {
  try {
    value ? localStorage.setItem(DRAFT_KEY, value) : localStorage.removeItem(DRAFT_KEY)
  }
  catch {}
}

const content = ref(loadDraft())
const showBtn = ref(false)
// 进来时有草稿就说明一下来源, 不想要可以一键清掉
const restoredDraft = ref(!!content.value)

function discardDraft() {
  content.value = ''
  saveDraft('')
  restoredDraft.value = false
}
const inputRef = ref(null)

// 表情插到光标位置, 不是直接甩在末尾; 超过上限就截断, 和后端列宽一致
async function insertEmoji(emoji) {
  const el = inputRef.value
  const start = el?.selectionStart ?? content.value.length
  const end = el?.selectionEnd ?? content.value.length
  content.value = (content.value.slice(0, start) + emoji + content.value.slice(end))
    .slice(0, FIELD_LIMITS.messageContent)
  await nextTick()
  if (el) {
    const pos = Math.min(start + emoji.length, content.value.length)
    el.focus()
    el.setSelectionRange(pos, pos)
  }
}

const dmRef = ref(null) // 弹幕 ref 对象
// 隐藏弹幕 / 循环播放属于个人偏好, 存在本地, 下次进来保持上次的选择
const PREF_HIDE_KEY = 'blog-message-hide'
const PREF_LOOP_KEY = 'blog-message-loop'
const PREF_SPEED_KEY = 'blog-message-speed'
// 弹幕速度是像素 / 秒: 慢一点看得清, 快一点不挡后面的内容
const DANMAKU_SPEEDS = [120, 200, 320]

function loadPref(key) {
  try {
    return localStorage.getItem(key) === '1'
  }
  catch {
    return false
  }
}

function savePref(key, value) {
  try {
    localStorage.setItem(key, value ? '1' : '0')
  }
  catch {}
}

const isHide = ref(loadPref(PREF_HIDE_KEY)) // 隐藏弹幕
const isLoop = ref(loadPref(PREF_LOOP_KEY)) // 循环播放

function loadSpeed() {
  try {
    const saved = Number(localStorage.getItem(PREF_SPEED_KEY))
    return DANMAKU_SPEEDS.includes(saved) ? saved : 200
  }
  catch {
    return 200
  }
}
const danmakuSpeed = ref(loadSpeed())

// 作者的欢迎弹幕: 重试加载时从它开始重建列表, 不能一条条往上叠
const WELCOME_DANMU = {
  avatar: '/images/config/user_avatar.webp',
  content: '大家好，我是作者，欢迎给我点一颗 Star!',
  nickname: '阵、雨',
}

// 弹幕列表
const danmus = ref([WELCOME_DANMU])

// 留言加载失败时页面上只剩作者欢迎语, 看起来像「还没有人留言」;
// 给一个重试入口, 用户不用刷新整页
const loadError = ref(false)
const loadingMessages = ref(false)

async function loadMessages() {
  if (loadingMessages.value) {
    return
  }
  loadingMessages.value = true
  try {
    const resp = await api.getMessages()
    await nextTick()
    danmus.value = [WELCOME_DANMU, ...(resp.data ?? [])]
    // 成功后才清错误: 在请求开始时清, 重试期间错误块 (含「重试中…」) 会立刻消失,
    // 慢请求看起来毫无反应; 失败时错误块也跟着弹回来
    loadError.value = false
  }
  catch (err) {
    console.error(err)
    loadError.value = true
  }
  finally {
    loadingMessages.value = false
  }
}

onMounted(loadMessages)

// 发送中: 连按回车 / 连点「发送」以前会发出重复留言
const sending = ref(false)

async function send(event) {
  // 中文输入法组词时按回车是在选词, 这时 v-model 还没更新, 发出去的是半截内容或空串。
  // 必须绑 keydown: 浏览器顺序是 keydown(229/isComposing) → compositionend →
  // keyup(13/isComposing=false), 绑 keyup 时这里的判断已经失效
  if (event?.isComposing || event?.keyCode === 229) {
    return
  }
  if (sending.value) {
    return
  }
  content.value = content.value.trim()
  if (!content.value) {
    window?.$message?.info('消息不能为空!')
    return
  }
  const data = {
    avatar: userStore.avatar,
    nickname: userStore.nickname,
    content: content.value,
  }
  // 以前是裸 await: 发送失败会留下未捕获的 rejection, 输入框也不该被清空
  sending.value = true
  let resp
  try {
    resp = await api.saveMessage(data)
  }
  catch (err) {
    console.error(err)
    return
  }
  finally {
    sending.value = false
  }
  // 需要审核时别人看不到这条留言, 不要先把它弹出去再等刷新时消失
  if (resp?.data && resp.data.is_review === false) {
    window?.$message?.info('留言已提交，审核通过后可见')
  }
  else {
    dmRef.value?.addDanmu(data)
  }
  content.value = ''
  // 草稿已经发出去了, 提示也该收起
  restoredDraft.value = false
}

watch(content, saveDraft)
watch(isHide, (val) => {
  savePref(PREF_HIDE_KEY, val)
  val ? dmRef.value.hide() : dmRef.value.show()
})
watch(isLoop, val => savePref(PREF_LOOP_KEY, val))
watch(danmakuSpeed, (val) => {
  try {
    localStorage.setItem(PREF_SPEED_KEY, String(val))
  }
  catch {}
})

// 根据后端配置动态获取封面, 没配置时用同源兜底图 (随前端一起发布, 不依赖 GitHub 能否访问);
// 都交给 BannerCover 按屏幕宽度取缩略图。图片挂了时露出下面的渐变底色
const DEFAULT_BANNER = '/images/page/message.webp'
const messageBannerGradient = 'linear-gradient(135deg, rgb(var(--c-primary)), rgb(var(--c-accent))) center center / cover no-repeat'
const coverSrc = computed(() => pageList.value.find(e => e.label === 'message')?.cover || DEFAULT_BANNER)
const coverStyle = computed(() => ({ background: messageBannerGradient }))
</script>

<template>
  <!-- banner-overlay 除了蒙层, 还提供 isolation: isolate 建立层叠上下文;
       少了它, BannerCover 那张 z-index:-2 的封面会跑到根层叠上下文后面,
       图片加载成功也看不见, 只剩渐变兜底色 -->
  <div :style="coverStyle" class="hero-full banner-overlay hero-height banner-fade-down absolute inset-x-0 overflow-hidden">
    <BannerCover :src="coverSrc" />
    <!-- 弹幕输入框: 宽度跟着视口收缩 (320px 的小屏上固定 350px 会左右各被裁掉),
         半透明底 + 毛玻璃让白字在任何自定义封面上都读得清, 也压住后面滚过的弹幕 -->
    <div data-message-card class="absolute inset-x-1 top-3/10 z-5 mx-auto max-w-[350px] w-[90vw] animate-zoom-in border-1 border-white/30 rounded-3xl bg-black/25 px-1 py-5 text-center text-light shadow-2xl backdrop-blur-sm lg:max-w-[420px]">
      <h1 class="text-2xl font-bold">
        留言板
      </h1>
      <!-- 静态站只展示已有留言: 没有后端收留言, 不给一个发不出去的输入框 -->
      <p v-if="!capabilities.comment" class="mt-6 text-sm text-#eee/80" data-message-readonly>
        这里展示大家的留言，静态站暂不支持发布
      </p>
      <div v-if="capabilities.comment" class="mt-6 h-9 flex justify-center lg:mt-6">
        <input
          ref="inputRef"
          v-model="content"
          :maxlength="FIELD_LIMITS.messageContent"
          class="w-3/4 border-1 rounded-2xl bg-transparent px-4 text-sm text-#eee outline-none focus:ring-2 focus:ring-white/70"
          placeholder="说点什么吧？"
          aria-label="留言内容"
          autocomplete="off"
          enterkeyhint="send"
          @click.stop="showBtn = true"
          @input="restoredDraft = false"
          @keydown.enter="send"
        >
        <button
          v-if="showBtn"
          class="ml-3 animate-back-in-right border-1 rounded-2xl px-4 disabled:opacity-60"
          :disabled="sending"
          @click="send"
        >
          发送
        </button>
      </div>
      <p v-if="restoredDraft" class="mt-2 text-xs text-#eee/80" data-draft-hint>
        已恢复上次未发送的留言
        <button type="button" class="ml-1 underline" data-discard-message-draft @click="discardDraft">
          清空
        </button>
      </p>
      <!-- 表情入口放在输入行下面: 卡片很窄, 塞进输入行会挤掉输入框 -->
      <div v-if="capabilities.comment" class="mt-2 flex justify-center" data-message-emoji>
        <UEmojiPicker @select="insertEmoji" />
      </div>
      <!-- 接近 255 字上限时才提示字数, 平时不占位置 -->
      <p
        v-if="content.length >= FIELD_LIMITS.messageContent - 50"
        class="mt-2 text-xs text-#eee/70 tabular-nums"
        data-message-count
      >
        {{ content.length }} / {{ FIELD_LIMITS.messageContent }}
      </p>
      <!-- 首次加载时弹幕区只有作者欢迎语, 和「还没有人留言」长得一样, 慢网络下
           让人以为留言丢了; 给一个轻量的加载提示 -->
      <p v-if="loadingMessages && !loadError" class="mt-3 text-sm text-#eee/70" role="status">
        留言加载中…
      </p>
      <!-- 加载失败时弹幕里只剩作者欢迎语, 看起来像没人留言; 给一个重试出口 -->
      <p v-if="loadError" class="mt-3 text-sm text-#eee" role="status">
        留言没加载出来，
        <button
          type="button"
          class="underline disabled:opacity-60"
          :disabled="loadingMessages"
          @click="loadMessages"
        >
          {{ loadingMessages ? '重试中…' : '点此重试' }}
        </button>
      </p>
      <ul class="ml-5 text-left text-white space-y-3">
        <!-- 用 <label> 包住文字和勾选框: 原来只有一行裸文字, 读屏不知道勾选框是干什么的,
             点文字也勾不上 -->
        <li class="mt-6 flex items-center">
          <label class="flex cursor-pointer items-center">
            循环播放：
            <input v-model="isLoop" type="checkbox">
          </label>
        </li>
        <li>
          <label class="flex items-center">
            弹幕速度：
            <select v-model.number="danmakuSpeed" data-danmaku-speed class="ml-1 rounded bg-black/30 px-1 text-white">
              <option :value="120">慢</option>
              <option :value="200">正常</option>
              <option :value="320">快</option>
            </select>
          </label>
        </li>
        <li class="space-x-3">
          操作弹幕：
          <button class="border-1 rounded-lg p-1 text-sm" @click="dmRef.play">
            播放
          </button>
          <button class="border-1 rounded-lg p-1 text-sm" @click="dmRef.pause">
            暂停
          </button>
          <button class="border-1 rounded-lg p-1 text-sm" @click="dmRef.stop">
            停止
          </button>
        </li>
        <li>
          <label class="flex cursor-pointer items-center">
            隐藏弹幕：
            <input v-model="isHide" type="checkbox">
          </label>
        </li>
      </ul>
    </div>
    <!-- 弹幕列表 -->
    <div class="absolute inset-0 top-[60px]">
      <vue-danmaku
        ref="dmRef"
        v-model:danmus="danmus"
        class="h-full w-full"
        :loop="isLoop"
        :speeds="danmakuSpeed"
        :channels="0"
        :top="5"
        :is-suspend="true"
      >
        <template #danmu="{ danmu }">
          <div class="flex items-center rounded-3xl bg-#00000060 px-2 py-1 text-white lg:px-4 lg:py-2">
            <img class="h-[28px] w-[28px] shrink-0 rounded-full object-cover" :src="avatarUrl(danmu.avatar)" alt="" loading="lazy">
            <span class="ml-2 text-sm"> {{ `${danmu.nickname} : ${decodeHtml(danmu.content)}` }}</span>
          </div>
        </template>
      </vue-danmaku>
    </div>
  </div>
</template>

<style scoped>
input::-webkit-input-placeholder {
  color: #eee;
}
</style>
