<script setup>
import { useWindowScroll, watchThrottled } from '@vueuse/core'
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import { useAppStore } from '@/store'
import { scrollBehavior } from '@/utils/motion'
import ThemePanel from './ThemePanel.vue'

const appStore = useAppStore()
const route = useRoute()
const router = useRouter()

// 随便逛逛: 请求在途时忽略重复点击, 免得连开好几个详情页
const randomizing = ref(false)
async function openRandomArticle() {
  if (randomizing.value) {
    return
  }
  randomizing.value = true
  try {
    const resp = await api.getRandomArticle()
    const id = resp?.data?.id
    if (id) {
      router.push(`/article/${id}`)
    }
    else {
      window.$message?.info('还没有公开文章')
    }
  }
  catch (err) {
    // 接口错误拦截器已经提示过, 这里只避免未捕获的 rejection
    console.error(err)
  }
  finally {
    randomizing.value = false
  }
}

const { y } = useWindowScroll()
const styleVal = ref('')
watchThrottled(y, () => {
  styleVal.value = (y.value > 20) ? 'opacity: 1; transform: translateX(-60px);' : ''
}, { throttle: 100 })

const FONT_SIZE_LABELS = { s: '小', m: '中', l: '大' }

/*
手机上右侧叠 4 个悬浮按钮会压住卡片, 按需精简:
- 主题 / 明暗: 手机顶栏的调色板里都有, 窄屏不再重复(desktopOnly)
- 阅读字号: 只影响文章正文, 只在文章页出现
*/
const options = computed(() => [
  {
    icon: 'i-mdi:palette-outline',
    label: '主题设置',
    themeToggle: true,
    desktopOnly: true,
    fn: () => appStore.setThemePanelFlag(!appStore.themePanelFlag),
  },
  {
    icon: 'i-mdi:dice-multiple-outline',
    label: '随便逛逛',
    fn: openRandomArticle,
  },
  {
    // 图标名直接写成 UnoCSS 类名, 构建时就生成 CSS, 不再运行时去 iconify CDN 拉
    // (bi / fluent / ph 三个集合只为几个图标而引入不值得, 换成已加载的 mdi 里的近似图标)
    icon: appStore.isDark ? 'i-mdi:weather-sunny' : 'i-mdi:weather-night',
    label: appStore.isDark ? '切换浅色模式' : '切换深色模式',
    desktopOnly: true,
    fn: () => appStore.toggleTheme(),
  },
  route?.name === 'Article' && {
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
    fn: () => window.scrollTo({ behavior: scrollBehavior(), top: 0 }),
  },
].filter(Boolean))
</script>

<template>
  <div class="side-tools fixed z-4 opacity-0 transition-600 -right-12 space-y-2" :style="styleVal">
    <button
      v-for="item of options" :key="item.label"
      type="button"
      class="side-tool h-9 w-9 cursor-pointer items-center justify-center rounded-full border-none"
      :class="[item.desktopOnly ? 'hidden lg:flex' : 'flex', item.themeToggle && appStore.themePanelFlag ? 'is-active' : '']"
      :aria-label="item.label"
      :title="item.label"
      :aria-expanded="item.themeToggle ? appStore.themePanelFlag : undefined"
      :data-theme-toggle="item.themeToggle ? '' : undefined"
      @click="item.fn"
    >
      <span class="block h-5 w-5" :class="item.icon" />
    </button>
  </div>
  <!-- 主题面板常驻在这里: 工具条在每个页面都有, 面板就跟着它走 -->
  <ThemePanel />
</template>

<style scoped>
/* 手机底部有常驻导航, 工具条往上让开; 桌面端保持原来的高度 */
.side-tools {
  bottom: calc(5rem + env(safe-area-inset-bottom));
}

@media (min-width: 1024px) {
  .side-tools {
    bottom: 5rem;
  }
}

.side-tool {
  color: var(--c-on-primary);
  background: rgb(var(--c-primary) / 0.92);
  box-shadow: 0 6px 16px -6px rgb(var(--c-primary) / 0.7);
  transition: transform 0.2s ease, background-color 0.2s ease, box-shadow 0.2s ease;
}

.side-tool:hover,
.side-tool.is-active {
  background: rgb(var(--c-accent));
  box-shadow: 0 8px 20px -6px rgb(var(--c-accent) / 0.7);
  transform: translateY(-2px);
}
</style>
