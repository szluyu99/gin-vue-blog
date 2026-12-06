<script setup>
import { storeToRefs } from 'pinia'
import { useAppStore } from '@/store'

const { blogConfig } = storeToRefs(useAppStore())
const articleHref = window.location.href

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
  <!-- 框底是主色淡底, 次要灰字压上去只有 4.2~4.4:1, 链接改用正文色 -->
  <div class="relative overflow-hidden border-l-4 border-primary rounded-r-xl bg-primary/4 px-4 py-3 leading-7">
    <div class="relative">
      <span class="i-mdi:copyright absolute right-0 top-0 text-2xl text-primary/30" aria-hidden="true" />
      <span class="text-primary font-bold"> 文章作者： </span>
      <RouterLink to="/" class="text-main !underline">
        {{ blogConfig.website_author }}
      </RouterLink>
    </div>
    <div>
      <span class="text-primary font-bold"> 文章链接： </span>
      <a :href="articleHref" class="break-all text-main !underline">
        {{ articleHref }}
      </a>
      <button class="ml-2 inline-flex items-center color-muted hover:text-primary" aria-label="复制文章链接" @click="copyLink">
        <span class="i-mdi:content-copy" aria-hidden="true" />
      </button>
    </div>
    <div>
      <span class="text-primary font-bold"> 版权声明： </span>
      <span>
        本博客所有文章除特别声明外，均采用
        <a
          href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank"
          rel="noopener noreferrer"
          class="text-main !underline"
        >
          CC BY-NC-SA 4.0
        </a>
        许可协议。转载请注明文章出处。
      </span>
    </div>
  </div>
</template>
