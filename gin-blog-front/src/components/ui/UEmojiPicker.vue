<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

/*
评论框和留言板共用的表情选择器: 不引第三方表情库, 一个固定的常用列表够用了。
选中后把表情交给父组件处理 (评论要插到光标位置, 留言板直接追加),
最近用过的存本地, 下次打开排在最前面。
*/
const emit = defineEmits(['select'])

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
const emojiOpen = ref(false)
const emojiBoxRef = ref(null)
const emojiToggleRef = ref(null)

// 点表情框和按钮以外的地方关掉, 免得挡住下面的内容
function onDocumentClick(e) {
  if (!emojiOpen.value) {
    return
  }
  const box = emojiBoxRef.value
  if (box && !box.contains(e.target)) {
    emojiOpen.value = false
  }
}

// Esc 关掉并把焦点还给表情按钮: 直接隐藏弹层会让焦点掉到 body,
// 再按 Tab 得从头绕一遍页面
function closeEmoji() {
  emojiOpen.value = false
  emojiToggleRef.value?.focus()
}

// 记到最近使用里, 再交给父组件插入
async function choose(emoji) {
  emit('select', emoji)
  recentEmojis.value = [emoji, ...recentEmojis.value.filter(item => item !== emoji)].slice(0, RECENT_EMOJI_MAX)
  try {
    localStorage.setItem(RECENT_EMOJI_KEY, JSON.stringify(recentEmojis.value))
  }
  catch {}
  await nextTick()
}

onMounted(() => document.addEventListener('click', onDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))
</script>

<template>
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
            @click="choose(emoji)"
          >
            {{ emoji }}
          </button>
        </div>
        <hr class="my-1 border-line border-dashed">
      </div>
      <button
        v-for="emoji in EMOJIS" :key="emoji" type="button"
        class="h-8 w-8 rounded text-lg hover:bg-surface-soft"
        @click="choose(emoji)"
      >
        {{ emoji }}
      </button>
    </div>
  </div>
</template>
