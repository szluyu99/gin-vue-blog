<script setup>
import { useMediaQuery } from '@vueuse/core'
import { computed } from 'vue'

import { coverUrl } from '@/utils'

/*
页面头图

以前封面是挂在元素 / 伪元素上的 CSS 背景: 浏览器要等样式计算完才发现图片,
而且按背景图的最低优先级下载 —— 详情页实测 LCP 的 80% 时间都花在等封面下完。
改成真正的 <img> 后可以标 fetchpriority=high, 和首屏内容一起抢带宽;
窄屏仍然走缩略图 (见 utils coverUrl), 手机不用下整张原图。
*/
const props = defineProps({
  src: { type: String, default: '' },
})

const narrow = useMediaQuery('(max-width: 767px)')
const url = computed(() => props.src ? coverUrl(props.src, narrow.value) : '')
</script>

<template>
  <img
    v-if="url"
    :src="url"
    alt=""
    class="banner-cover-img"
    loading="eager"
    fetchpriority="high"
    decoding="async"
  >
</template>
