<script setup>
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useAppStore } from '@/store'

const props = defineProps({
  // 转载 / 翻译的文章可能填了原文地址, 版权说明里给出入口
  article: { type: Object, default: () => ({}) },
})

const { blogConfig } = storeToRefs(useAppStore())
const articleHref = window.location.href

// 只放行 http(s): 后台填 javascript: 之类会被浏览器当成脚本执行
const originalUrl = computed(() => {
  const url = String(props.article?.original_url ?? '').trim()
  return /^https?:\/\//i.test(url) ? url : ''
})

// 复制文章链接: 有的浏览器/非 https 环境没有 navigator.clipboard, 用隐藏 textarea 兜底
async function copyLink() {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(articleHref)
    }
    else {
      const el = document.createElement('textarea')
      el.value = articleHref
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      document.execCommand('copy')
      document.body.removeChild(el)
    }
    window.$message?.success('链接已复制')
  }
  catch (err) {
    console.error(err)
    window.$message?.error('复制失败，请手动选中链接复制')
  }
}
</script>

<template>
  <!-- 脚注样式: 一条细线 + 小字, 不再用一个带主色边的色块把正文切断 -->
  <div class="copyright-note mt-10 border-t border-line pt-4 text-sm color-muted leading-7">
    <div>
      <span class="font-medium text-main">作者</span>
      <RouterLink to="/" class="mx-1 text-main underline decoration-line underline-offset-4 hover:text-primary">
        {{ blogConfig.website_author }}
      </RouterLink>
    </div>
    <div class="break-all">
      <span class="font-medium text-main">链接</span>
      <a :href="articleHref" class="mx-1 text-main underline decoration-line underline-offset-4 hover:text-primary">
        {{ articleHref }}
      </a>
      <button class="inline-flex items-center align-middle hover:text-primary" aria-label="复制文章链接" title="复制文章链接" @click="copyLink">
        <span class="i-mdi:content-copy" aria-hidden="true" />
      </button>
    </div>
    <div v-if="originalUrl" class="break-all">
      <span class="font-medium text-main">原文</span>
      <a
        :href="originalUrl" target="_blank" rel="noopener noreferrer nofollow"
        class="mx-1 text-main underline decoration-line underline-offset-4 hover:text-primary"
      >
        {{ originalUrl }}
      </a>
    </div>
    <div>
      <span class="font-medium text-main">版权</span>
      本文除特别声明外采用
      <a
        href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank"
        rel="noopener noreferrer"
        class="mx-1 text-main underline decoration-line underline-offset-4 hover:text-primary"
      >
        CC BY-NC-SA 4.0
      </a>
      许可协议，转载请注明出处。
    </div>
  </div>
</template>
