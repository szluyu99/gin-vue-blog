<script setup>
import { computed, onBeforeUnmount } from 'vue'

import { htmlToSpeechText, useSpeech } from '@/composables/useSpeech'
import { tagArticlesPath } from '@/utils'
import { copyText } from '@/utils/clipboard'

const props = defineProps({
  tagList: {
    type: Array,
    default: () => [],
  },
  // 渲染后的正文 HTML, 用来朗读; 不传就不显示朗读按钮
  content: {
    type: String,
    default: '',
  },
  // 朗读语速, 由主题面板的「阅读」设置决定
  speechRate: {
    type: Number,
    default: 1,
  },
})

/*
朗读: 用浏览器自带的语音合成念正文, 不走任何服务。
切到别的页面就停, 免得声音跟着跑。
*/
const speech = useSpeech(() => htmlToSpeechText(props.content), 120, () => props.speechRate)
const canSpeak = computed(() => speech.supported && !!htmlToSpeechText(props.content))
onBeforeUnmount(speech.stop)

function toggleSpeech() {
  if (speech.speaking.value) {
    speech.stop()
    window.$message?.info('已停止朗读')
    return
  }
  if (!speech.start()) {
    window.$message?.info('这篇文章还没有可以朗读的正文')
    return
  }
  window.$message?.success(`开始朗读，共 ${speech.total.value} 段，再点一次停止`)
}

const speechLabel = computed(() => (speech.speaking.value
  ? `停止朗读（第 ${speech.progress.value}/${speech.total.value} 段）`
  : '朗读全文'))

const shareLinks = {
  // 微博 / QQ / Telegram 都有网页分享地址, 带上当前页面地址和标题
  weibo: (url, title) => `https://service.weibo.com/share/share.php?url=${url}&title=${title}`,
  qq: (url, title) => `https://connect.qq.com/widget/shareqq/index.html?url=${url}&title=${title}`,
  telegram: (url, title) => `https://t.me/share/url?url=${url}&text=${title}`,
}

// 手机浏览器支持系统分享面板 (微信 / 备忘录 / 隔空投送等), 桌面多数不支持
const canNativeShare = computed(() => typeof navigator !== 'undefined' && typeof navigator.share === 'function')

async function shareNative() {
  try {
    await navigator.share({ title: document.title, url: window.location.href })
  }
  catch (err) {
    // 用户点了取消 (AbortError) 不算错误, 不弹提示
    if (err?.name !== 'AbortError') {
      console.error(err)
    }
  }
}

// 复制链接: 桌面浏览器没有系统分享, 微信按钮又是按手机场景命名的;
// 一个通用的复制入口比让人自己去地址栏选更顺手
async function copyLink() {
  try {
    await copyText(window.location.href)
    window.$message?.success('链接已复制')
  }
  catch (err) {
    console.error(err)
    window.$message?.info('请复制浏览器地址栏的链接')
  }
}

// 写笔记 / 发给朋友时常用 Markdown 链接, 省得复制完再手动排版
async function copyMarkdown() {
  const markdown = `[${document.title}](${window.location.href})`
  try {
    await copyText(markdown)
    window.$message?.success('Markdown 链接已复制')
  }
  catch (err) {
    console.error(err)
    window.$message?.info('请复制浏览器地址栏的链接')
  }
}

// 想存成 PDF 或纸质收藏时, 直接调起浏览器打印; 打印样式已经单独处理过
function printArticle() {
  window.print()
}

async function shareTo(platform) {
  const url = window.location.href
  const encodedUrl = encodeURIComponent(url)
  const encodedTitle = encodeURIComponent(document.title)

  // 微信没有网页分享入口, 复制链接让用户自己粘贴; 非 https 时 clipboard 可能不存在
  if (platform === 'wechat') {
    try {
      await copyText(url)
      window.$message?.success('链接已复制，去微信里粘贴给好友吧')
    }
    catch (err) {
      console.error(err)
      window.$message?.info('请复制浏览器地址栏的链接分享到微信')
    }
    return
  }

  const link = shareLinks[platform]?.(encodedUrl, encodedTitle)
  if (link) {
    window.open(link, '_blank', 'noopener,noreferrer')
  }
}
</script>

<template>
  <div>
    <div class="flex items-center justify-between">
      <div class="flex flex-wrap items-center gap-2">
        <RouterLink v-for="tag of tagList" :key="tag.id" :to="tagArticlesPath(tag)">
          <span class="inline-block rounded-full bg-primary/6 px-2.5 py-1 text-xs text-primary transition-colors hover:bg-primary lg:text-sm hover:text-on-primary">
            {{ tag.name }}
          </span>
        </RouterLink>
      </div>

      <!-- 分享入口有七八个, 窄屏上放不下就折到下一行, 不能把标签或按钮挤出屏幕 -->
      <div class="flex flex-wrap items-center justify-end gap-2 text-xl" role="group" aria-label="分享文章">
        <!-- 朗读: 浏览器支持语音合成时才出现; 播放中再点一次停止 -->
        <button
          v-if="canSpeak"
          type="button" class="share-btn" :aria-label="speechLabel" :title="speechLabel"
          :aria-pressed="speech.speaking.value" data-speech
          @click="toggleSpeech"
        >
          <span :class="speech.speaking.value ? 'i-mdi:stop-circle-outline' : 'i-mdi:volume-high'" class="cursor-pointer text-primary" />
        </button>
        <!-- 系统分享面板: 手机上直接调起微信 / 隔空投送等, 比逐个平台点更方便 -->
        <button v-if="canNativeShare" type="button" class="share-btn" aria-label="系统分享" title="系统分享" @click="shareNative">
          <span class="i-mdi:share-variant cursor-pointer text-primary" />
        </button>
        <button type="button" class="share-btn" aria-label="复制文章链接" title="复制文章链接" @click="copyLink">
          <span class="i-mdi:link-variant cursor-pointer text-primary" />
        </button>
        <button type="button" class="share-btn" aria-label="复制 Markdown 链接" title="复制 Markdown 链接" @click="copyMarkdown">
          <span class="i-mdi:language-markdown cursor-pointer text-primary" />
        </button>
        <button type="button" class="share-btn" aria-label="打印文章" title="打印文章" @click="printArticle">
          <span class="i-mdi:printer-outline cursor-pointer text-primary" />
        </button>
        <button type="button" class="share-btn" aria-label="分享到微信" title="分享到微信" @click="shareTo('wechat')">
          <span class="i-mdi:wechat cursor-pointer text-green" />
        </button>
        <button type="button" class="share-btn" aria-label="分享到微博" title="分享到微博" @click="shareTo('weibo')">
          <span class="i-mdi:sina-weibo cursor-pointer text-orange" />
        </button>
        <button type="button" class="share-btn" aria-label="分享到 QQ" title="分享到 QQ" @click="shareTo('qq')">
          <span class="i-mdi:qqchat cursor-pointer text-red" />
        </button>
        <button type="button" class="share-btn" aria-label="分享到 Telegram" title="分享到 Telegram" @click="shareTo('telegram')">
          <span class="i-mdi:telegram cursor-pointer text-blue" />
        </button>
      </div>
    </div>
    <!-- 朗读进度: 声音有时要等一拍才出来, 给一个看得见的状态 -->
    <p
      v-if="speech.speaking.value"
      class="mt-2 text-right text-xs color-muted"
      aria-live="polite"
      data-speech-status
    >
      正在朗读第 {{ speech.progress.value }} / {{ speech.total.value }} 段 · 点停止
    </p>
  </div>
</template>

<style scoped>
/* 图标只有 20px 左右, 手机上一指头点不准: 用透明伪元素把可点区域撑到 40px,
   不占布局空间, 不会把同一行的标签挤走 */
.share-btn {
  position: relative;
}

.share-btn::after {
  position: absolute;
  inset: -10px;
  content: '';
}
</style>
