<script setup>
import { useWindowScroll, watchThrottled } from '@vueuse/core'
import { computed, ref } from 'vue'
import { useAppStore } from '@/store'

const appStore = useAppStore()

const { y } = useWindowScroll()
const styleVal = ref('')
watchThrottled(y, () => {
  styleVal.value = (y.value > 20) ? 'opacity: 1; transform: translateX(-40px);' : ''
}, { throttle: 100 })

const FONT_SIZE_LABELS = { s: '小', m: '中', l: '大' }

const options = computed(() => [
  {
    // 图标名直接写成 UnoCSS 类名, 构建时就生成 CSS, 不再运行时去 iconify CDN 拉
    // (bi / fluent / ph 三个集合只为几个图标而引入不值得, 换成已加载的 mdi 里的近似图标)
    icon: appStore.isDark ? 'i-mdi:weather-sunny' : 'i-mdi:weather-night',
    label: appStore.isDark ? '切换浅色模式' : '切换深色模式',
    fn: () => appStore.toggleTheme(),
  },
  {
    icon: 'i-mdi:format-size',
    label: `切换阅读字号（当前${FONT_SIZE_LABELS[appStore.fontSize]}）`,
    fn: () => {
      const size = appStore.cycleFontSize()
      window.$message?.info(`阅读字号：${FONT_SIZE_LABELS[size]}`)
    },
  },
  {
    icon: 'i-mdi:arrow-up-bold',
    label: '回到顶部',
    fn: () => window.scrollTo({ behavior: 'smooth', top: 0 }),
  },
])
</script>

<template>
  <div class="fixed bottom-20 z-4 text-white transition-600 -right-9 space-y-1" :style="styleVal">
    <button
      v-for="item of options" :key="item.icon"
      type="button"
      class="f-c-c cursor-pointer rounded-sm border-none bg-#49b1f5 p-1 duration-300 hover:bg-amber"
      :aria-label="item.label"
      :title="item.label"
      @click="item.fn"
    >
      <span class="block h-5 w-5" :class="item.icon" />
    </button>
  </div>
</template>
