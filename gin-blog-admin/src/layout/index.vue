<script setup>
import { useMediaQuery } from '@vueuse/core'
import { NLayout, NLayoutSider } from 'naive-ui'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import themes from '@/assets/themes'
import { useTagStore, useThemeStore } from '@/store'
import AppHeader from './header/index.vue'

import Sidebar from './sidebar/index.vue'
import AppTags from './tags/index.vue'

const themeStore = useThemeStore()
const tagStore = useTagStore()
const currentRoute = useRoute()
const router = useRouter()

// 每页一个 h1, 只在读屏里可见: 后台页面原来没有任何一级标题,
// 标题大纲从 h2 开始; 页面标题以路由 meta 为准 (动态菜单里就是菜单名)
const pageTitle = computed(() => currentRoute.meta.title || currentRoute.name || '后台管理')

// 手机上 220px 的侧栏会把内容挤成一条, 窄屏固定收成图标栏 (不改用户在桌面上的选择)
const isNarrow = useMediaQuery('(max-width: 767px)')
const collapsed = computed(() => themeStore.collapsed || isNarrow.value)

// 缓存的路由名
// router.getRoutes() 不是响应式的, 单靠它这个 computed 会永久缓存首次结果,
// 登录后动态添加的路由进不了 KeepAlive, 必须刷新页面才生效。
// 这里挂上 tagStore.tags 做依赖: 访问过的页面一定先进标签栏, 再需要被缓存
const keepAliveRouteNames = computed(() => {
  void tagStore.tags.length
  return router.getRoutes()
    .filter(route => route.meta?.keepAlive)
    .map(route => route.name)
})
</script>

<template>
  <NLayout has-sider class="app-shell h-full w-full">
    <!-- 左侧边栏 -->
    <NLayoutSider
      class="app-sider"
      collapse-mode="width"
      :collapsed-width="64"
      :width="220"
      :native-scrollbar="false"
      :collapsed="collapsed"
    >
      <Sidebar />
    </NLayoutSider>
    <!-- 右半部分: 外层不能用 article 包 main (地标不能嵌在 article 里) -->
    <div class="flex flex-1 flex-col overflow-hidden">
      <!-- 头部 -->
      <header
        class="app-header relative z-10 flex items-center px-4"
        :style="{ height: `${themes.header.height}px` }"
      >
        <AppHeader />
      </header>
      <!-- 标签栏: 打开的页面之间切换, 是一个导航地标 -->
      <nav v-if="themes.tags.visible" class="app-tags" aria-label="已打开的页面">
        <AppTags :style="{ height: `${themes.tags.height}px` }" />
      </nav>
      <!-- 主体内容: 整页唯一的主内容地标 -->
      <main class="flex-1 overflow-hidden">
        <h1 class="sr-only">
          {{ pageTitle }}
        </h1>
        <RouterView v-slot="{ Component, route }">
          <KeepAlive :include="keepAliveRouteNames">
            <component
              :is="Component"
              v-if="tagStore.reloading"
              :key="tagStore.aliveKeys[route.name] || route.name || route.path"
            />
          </keepalive>
        </RouterView>
      </main>
    </div>
  </NLayout>
</template>
