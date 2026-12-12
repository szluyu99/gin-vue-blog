<script setup>
import { copyText } from '@/utils/clipboard'

/*
申请友链要按固定格式贴名称 / 简介 / 链接 / 头像, 手抄容易漏。
给一个复制按钮, 拿到模板后改掉链接就行。
*/
const LINK_INFO = [
  '名称：阵、雨的个人博客',
  '简介：往事随风而去',
  '链接：',
  '头像：https://raw.githubusercontent.com/szluyu99/gin-vue-blog/main/images/common/header.webp',
].join('\n')

async function copyLinkInfo() {
  try {
    await copyText(LINK_INFO)
    window.$message?.success('友链信息模板已复制')
  }
  catch (err) {
    console.error(err)
    window.$message?.info('复制失败，请手动选择上面的信息')
  }
}
</script>

<template>
  <div class="space-y-5">
    <p class="flex items-center text-xl">
      <span class="i-mdi:link-variant-plus mr-4 text-primary" />
      <span class="color-main font-bold"> 申请友链 </span>
    </p>
    <!-- 添加友链格式 -->
    <blockquote class="relative border-l-3 border-primary rounded-r-lg bg-primary/8 px-4 py-3 leading-7">
      <button
        type="button"
        class="absolute right-2 top-2 flex items-center gap-1 border border-line rounded-full bg-surface/80 px-2 py-0.5 text-xs color-muted transition-colors hover:text-primary"
        @click="copyLinkInfo"
      >
        <span class="i-mdi:content-copy" aria-hidden="true" /> 复制模板
      </button>
      <p>名称：阵、雨的个人博客</p>
      <p>简介：往事随风而去</p>
      <!-- break-all: 这串 URL 已经快占满整行, 窄屏下不断行会撑破容器 -->
      <p class="break-all">
        头像：https://raw.githubusercontent.com/szluyu99/gin-vue-blog/main/images/common/header.webp
      </p>
    </blockquote>
    <p>
      需要交换友链的在下方留言💖:
    </p>
    <blockquote class="border-l-3 border-primary rounded-r-lg bg-primary/8 px-4 py-3 leading-7">
      友链信息展示需要，您的信息格式要包含：名称、介绍、链接、头像
    </blockquote>
  </div>
</template>
