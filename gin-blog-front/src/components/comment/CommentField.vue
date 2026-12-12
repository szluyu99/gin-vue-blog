<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import { avatarUrl } from '@/utils'
import { clearDraft, loadDraft, saveDraft } from '@/utils/commentDraft'
import { FIELD_LIMITS } from '@/utils/limits'
import { petEmit } from '@/utils/pet'

const props = defineProps({
  // 评论类型 1-文章 2-友链
  type: Number,
  // 是否显示
  show: Boolean,
  // 主题 id
  topicId: Number,
  // 以下三项不为空时是"回复框": 以前由父组件通过模板 ref 直接改内部的 data,
  // 按 v-for 下标取 ref 会改到别人的回复框, 改成入参传进来
  nickname: { type: String, default: '' },
  replyUserId: { type: Number, default: 0 },
  parentId: { type: Number, default: 0 },
  // 回复框是点「回复」才出现的, 挂载后直接把光标放进输入框
  autofocus: { type: Boolean, default: false },
})

const emit = defineEmits(['afterSubmit', 'cancel']) // 调用父方法
const [userStore, appStore] = [useUserStore(), useAppStore()]

const data = reactive({
  nickname: props.nickname, // * 回复用户, 不为空则说明是回复框
  content: '', // 回复内容
  topic_id: props.topicId ?? 0, // 主题 id
  reply_user_id: props.replyUserId, // 回复用户 id
  parent_id: props.parentId, // 父评论 id
  type: props.type,
})

// 判断是回复还是评论: 存在 nickname 则是回复
const isReply = computed(() => !!data.nickname)

// 快满 500 字时才显示字数: 平时不占位置, 输入到接近上限才提醒
const nearLimit = computed(() => data.content.length >= FIELD_LIMITS.commentContent - 50)

// 常用表情; 第一个版本不引第三方表情库, 够聊天用了
const EMOJIS = [
  '😀',
  '😄',
  '😁',
  '😆',
  '😂',
  '🤣',
  '😊',
  '😇',
  '🙂',
  '🙃',
  '😉',
  '😍',
  '🥰',
  '😘',
  '😋',
  '😜',
  '🤪',
  '🤔',
  '🤨',
  '😐',
  '😏',
  '😒',
  '😞',
  '😔',
  '😢',
  '😭',
  '😤',
  '😡',
  '🥺',
  '😱',
  '😴',
  '🤯',
  '👍',
  '👎',
  '👏',
  '🙏',
  '💪',
  '🤝',
  '👌',
  '✌️',
  '❤️',
  '💔',
  '🔥',
  '🎉',
  '✨',
  '🌹',
  '🍀',
  '☕',
]

// 同一条评论下切换回复对象时组件不会重建, 这里把新的回复对象同步进 data
// (只同步回复对象, 不清空已经写的内容)
watch(() => [props.nickname, props.replyUserId, props.parentId], ([nickname, replyUserId, parentId]) => {
  data.nickname = nickname
  data.reply_user_id = replyUserId
  data.parent_id = parentId
})

/*
草稿: 写了一半切走页面 / 刷新 / 误关标签, 回来还能接着写。
正文框和回复框各存一份, 同一篇文章下互不覆盖; 防抖 300ms 写一次,
卸载时再补写一次, 避免刚敲完就导航丢掉最后几个字。
*/
const draftBox = computed(() => ({
  type: props.type,
  topicId: props.topicId ?? 0,
  scope: isReply.value ? 'reply' : 'root',
}))
const restoredFromDraft = ref(false)
let draftTimer = null
watch(() => data.content, (content) => {
  clearTimeout(draftTimer)
  draftTimer = setTimeout(saveDraft, 300, draftBox.value, content)
})
onBeforeUnmount(() => {
  clearTimeout(draftTimer)
  saveDraft(draftBox.value, data.content)
})

// 提交中: 连点「提交」或连按 Ctrl+Enter 以前会发出两条一模一样的评论
const submitting = ref(false)

// 提交评论
async function submitComment() {
  if (submitting.value) {
    return
  }
  // 判断是否登录
  // 刷新后 loggedIn 为 true 但资料还没回来, userId 是空的: 不能当成未登录
  if (!userStore.loggedIn) {
    appStore.setLoginFlag(true)
    return
  }
  // 判断内容不为空
  if (!data.content.trim()) {
    window.$message?.error('评论内容不能为空')
    return
  }

  // 调用接口
  submitting.value = true
  try {
    const resp = await api.saveComment(data)
    // 需要审核时内容不会立刻公开, 不能只说「评论成功」让用户以为已经显示出来了
    const created = resp?.data
    const visible = !created || created.is_review !== false
    window.$message?.info(visible ? '评论成功' : '评论已提交，审核通过后可见')
    data.content = ''
    clearDraft(draftBox.value)
    petEmit('comment')

    // 先通知父组件刷新, 再让它关掉回复框 (关掉会卸载本组件)
    emit('afterSubmit', created)
    isReply.value && emit('cancel')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    submitting.value = false
  }
}

// 最近用过的表情: 常用的一两个不用每次在长列表里翻
const RECENT_EMOJI_KEY = 'blog-recent-emojis'
const RECENT_EMOJI_MAX = 8

function loadRecentEmojis() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_EMOJI_KEY) ?? '[]')
    if (!Array.isArray(list)) {
      return []
    }
    return list.filter(item => EMOJIS.includes(item)).slice(0, RECENT_EMOJI_MAX)
  }
  catch {
    return []
  }
}

const recentEmojis = ref(loadRecentEmojis())

// 表情框
const emojiOpen = ref(false)
const textareaRef = ref(null)
const emojiBoxRef = ref(null)
const emojiToggleRef = ref(null)

// 点表情框和按钮以外的地方关掉, 免得挡住下面的评论
function onDocumentClick(e) {
  if (!emojiOpen.value) {
    return
  }
  const box = emojiBoxRef.value
  if (box && !box.contains(e.target)) {
    emojiOpen.value = false
  }
}

// Esc 关掉并把焦点还给表情按钮: 键盘打开后焦点在按钮上, 直接隐藏弹层
// 会让焦点掉到 body, 再按 Tab 得从头绕一遍页面
function closeEmoji() {
  emojiOpen.value = false
  emojiToggleRef.value?.focus()
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
  // 上次没发出去的草稿: 只在空框时恢复, 不让它覆盖父组件已经填好的内容
  if (!data.content) {
    const draft = loadDraft(draftBox.value)
    if (draft) {
      data.content = draft
      restoredFromDraft.value = true
    }
  }
  // 回复框: 点完「回复」就能直接打字, 手机上浏览器也会把它滚进可视区
  if (props.autofocus) {
    textareaRef.value?.focus()
  }
})
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))

// 插到光标位置而不是简单追加: 用户可能想在一句话中间加表情
async function insertEmoji(emoji) {
  const el = textareaRef.value
  const start = el?.selectionStart ?? data.content.length
  const end = el?.selectionEnd ?? data.content.length
  data.content = data.content.slice(0, start) + emoji + data.content.slice(end)
  recentEmojis.value = [emoji, ...recentEmojis.value.filter(item => item !== emoji)].slice(0, RECENT_EMOJI_MAX)
  try {
    localStorage.setItem(RECENT_EMOJI_KEY, JSON.stringify(recentEmojis.value))
  }
  catch {}
  await nextTick()
  if (el) {
    const pos = start + emoji.length
    el.focus()
    el.setSelectionRange(pos, pos)
  }
}

// 输入框提示语
const placeholderText = computed(() =>
  (data.nickname ? `回复 @${data.nickname}：` : '留下点什么吧...'),
)
</script>

<template>
  <!-- 描边用主题线色: 原来写死 #90939950, 切到深色/彩色主题后这条灰边和背景几乎融在一起 -->
  <div v-if="show" class="mt-4 flex border-1 border-line border-rounded-1rem border-solid p-2">
    <img class="h-9 w-9 shrink-0 rounded-full bg-surface-soft object-cover" :src="avatarUrl(userStore.avatar)" alt="我的头像">
    <div class="my-1 ml-3 min-w-0 flex-1">
      <textarea
        ref="textareaRef"
        v-model="data.content"
        :placeholder="placeholderText"
        aria-label="评论内容"
        rows="5"
        :maxlength="FIELD_LIMITS.commentContent"
        class="w-full rounded bg-surface-soft p-2 text-main outline-none placeholder:text-muted focus:ring-2 focus:ring-primary/60"
        @input="restoredFromDraft = false"
        @keydown.ctrl.enter.prevent="submitComment"
        @keydown.meta.enter.prevent="submitComment"
      />
      <div class="flex justify-between">
        <!-- 表情框: 按钮和弹层放在同一个容器里, 点它们不会被"点外部关闭"误伤;
             Esc 挂在这个容器上, 焦点在按钮或弹层里都能收到 -->
        <div ref="emojiBoxRef" class="relative" @keydown.esc.stop.prevent="closeEmoji">
          <button
            ref="emojiToggleRef"
            type="button"
            class="block"
            aria-label="插入表情"
            :aria-expanded="emojiOpen"
            @click="emojiOpen = !emojiOpen"
          >
            <span class="i-mdi:emoticon-happy-outline text-xl text-orange" aria-hidden="true" />
          </button>
          <div
            v-if="emojiOpen" role="dialog" aria-label="表情"
            class="absolute bottom-full left-0 z-10 mb-1 max-w-[calc(100vw-5rem)] w-60 flex flex-wrap gap-1 rounded-lg bg-surface p-2 shadow-lg"
          >
            <div v-if="recentEmojis.length" class="w-full" data-recent-emojis>
              <p class="px-1 pb-0.5 text-xs color-muted">
                最近使用
              </p>
              <div class="flex flex-wrap gap-1">
                <button
                  v-for="emoji in recentEmojis" :key="`recent-${emoji}`" type="button"
                  class="h-8 w-8 rounded text-lg hover:bg-surface-soft"
                  @click="insertEmoji(emoji)"
                >
                  {{ emoji }}
                </button>
              </div>
              <hr class="my-1 border-line border-dashed">
            </div>
            <button
              v-for="emoji in EMOJIS" :key="emoji" type="button"
              class="h-8 w-8 rounded text-lg hover:bg-surface-soft"
              @click="insertEmoji(emoji)"
            >
              {{ emoji }}
            </button>
          </div>
        </div>
        <div class="flex items-center">
          <!-- 恢复草稿时说明一下文字的来源, 用户敲下第一个字就收起来 -->
          <span v-if="restoredFromDraft" class="mr-3 text-xs color-muted" data-draft-hint>已恢复上次未发送的草稿</span>
          <span
            v-if="nearLimit"
            class="mr-3 text-xs color-muted tabular-nums"
            data-comment-count
          >{{ data.content.length }} / {{ FIELD_LIMITS.commentContent }}</span>
          <button
            v-if="data.nickname"
            type="button"
            class="mr-4 btn-secondary"
            @click="emit('cancel')"
          >
            取消
          </button>
          <button
            type="button" class="the-button border-none disabled:cursor-not-allowed disabled:opacity-60"
            :disabled="submitting" @click="submitComment"
          >
            {{ submitting ? '提交中…' : '提交' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
textarea {
  /* 底色和文字色都跟主题走: 原来在样式里写死了一个近白底色,
     深色模式下浅色文字压上去几乎看不见 (对比度约 1.2:1) */
  resize: none;
}
</style>
