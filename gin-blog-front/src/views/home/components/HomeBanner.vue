<script setup>
import { useMediaQuery } from '@vueuse/core'
import EasyTyper from 'easy-typer-js'
import { storeToRefs } from 'pinia'

import { computed, onMounted, reactive, ref } from 'vue'
import { useAppStore } from '@/store'
import { coverUrl, getOneSentence } from '@/utils'
import { scrollBehavior } from '@/utils/motion'

const { pageList, blogConfig } = storeToRefs(useAppStore())
const bannerRef = ref(null)

// 打字机特效配置
const typer = reactive({
  output: '',
  isEnd: false, // 全局控制是否终止
  speed: 100, // 打字速度(每字毫秒), 300 一句话要打七八秒, 太慢
  singleBack: false, // 单次的回滚
  sleep: 0, // 完整输出一句话后, 睡眠一定时候后触发回滚事件
  type: 'normal', // rollback, normal
  backSpeed: 80, // 回滚速度
  sentencePause: false, // 运行完毕后, 句子是否暂停显示
})

onMounted(() => {
  startTyper()
})

async function startTyper() {
  // 一言 + 打字机特效, 接口不通时 getOneSentence 内部会随机取一句内置文案
  const one = await getOneSentence()
  // EasyTyper 靠构造函数直接开始打字, 返回实例只是为了不写成裸 new
  return new EasyTyper(typer, one, () => {}, () => {})
}

function scrollDown() {
  window.scrollTo({
    behavior: scrollBehavior(),
    // 滚到封面正下方, 和内容区的起点对齐(封面高度就是 100svh)
    top: bannerRef.value?.offsetHeight ?? document.documentElement.clientHeight,
  })
}

// 窄屏用缩略图, 见 utils coverUrl
const narrow = useMediaQuery('(max-width: 767px)')

// 根据后端配置动态获取封面。图片请求失败时露出下面的渐变底色, 不是一个黑块/白块
const coverStyle = computed(() => {
  const page = pageList.value.find(e => e.label === 'home')
  const gradient = 'linear-gradient(135deg, rgb(var(--c-primary)), rgb(var(--c-accent))) center center / cover no-repeat'
  return page?.cover
    ? `background: url('${coverUrl(page.cover, narrow.value)}') center center / cover no-repeat, ${gradient};`
    : `background: ${gradient};`
})
</script>

<template>
  <!-- 贴顶 + hero-height(100svh): 以前是 bottom-0 + h-screen(100vh), 手机浏览器有工具栏时
       bottom-0 按「工具栏展开」的小视口算、100vh 按「工具栏收起」的大视口算, 封面被顶上去一截,
       和下面按 100vh 排的内容之间空出一条工具栏高的白带 -->
  <div ref="bannerRef" class="hero-height banner-overlay banner-fade-down absolute left-0 right-0 top-0 text-center text-white" :style="coverStyle">
    <div class="absolute inset-x-0 mt-[40vh] px-4 text-center space-y-4">
      <h1 class="banner-title animate-zoom-in text-4xl font-bold tracking-wide lg:text-6xl">
        {{ blogConfig.website_name }}
      </h1>
      <!-- min-h: 打字过程中句子从 1 行变 2 行时不要把下面的内容顶下去 -->
      <!-- 一言放进一块毛玻璃胶囊里, 封面再花也读得清 -->
      <div class="min-h-14 f-c-c">
        <p class="hero-quote inline-block rounded-full px-5 py-2 text-base lg:text-xl">
          {{ typer.output }}
          <span class="animate-pulse"> | </span>
        </p>
      </div>
      <!-- 社交信息（移动端专用）: 图标本身没有文字, 必须给链接起名字,
           否则读屏只会念「链接」 -->
      <div v-if="blogConfig.qq || blogConfig.github || blogConfig.gitee" class="text-2xl lg:hidden space-x-5">
        <a v-if="blogConfig.qq" :href="`http://wpa.qq.com/msgrd?v=3&uin=${blogConfig.qq}&site=qq&menu=yes`" target="_blank" rel="noopener noreferrer" aria-label="通过 QQ 联系" title="QQ">
          <span class="i-ant-design:qq-circle-filled inline-block" aria-hidden="true" />
        </a>
        <a v-if="blogConfig.github" :href="blogConfig.github" target="_blank" rel="noopener noreferrer" aria-label="GitHub 主页" title="GitHub">
          <span class="i-mdi:github inline-block" aria-hidden="true" />
        </a>
        <a v-if="blogConfig.gitee" :href="blogConfig.gitee" target="_blank" rel="noopener noreferrer" aria-label="Gitee 主页" title="Gitee">
          <span class="i-simple-icons:gitee inline-block" aria-hidden="true" />
        </a>
      </div>
    </div>
    <!-- 向下滚动 -->
    <button
      type="button"
      aria-label="向下滚动"
      class="absolute bottom-0 left-0 w-full cursor-pointer border-none bg-transparent p-0"
      @click="scrollDown"
    >
      <span class="mb-4 h-10 w-10 inline-flex animate-bounce items-center justify-center border border-white/40 rounded-full bg-white/10 backdrop-blur-sm">
        <span class="i-ep:arrow-down-bold text-xl text-white" />
      </span>
    </button>
  </div>
</template>

<style scoped>
.hero-quote {
  background: rgb(0 0 0 / 0.18);
  border: 1px solid rgb(255 255 255 / 0.18);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
}
</style>
