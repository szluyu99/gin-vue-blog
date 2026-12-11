<script setup>
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue'

import AmbientLight from '@/components/effects/AmbientLight.vue'
import ConfettiBurst from '@/components/effects/ConfettiBurst.vue'
import ReadingProgress from '@/components/effects/ReadingProgress.vue'
import AppHeader from '@/components/layout/AppHeader.vue'
import MobileBottomNav from '@/components/layout/MobileBottomNav.vue'
import GlobalModal from '@/components/modal/index.vue'
import MusicPlayer from '@/components/music/MusicPlayer.vue'
import SideTools from '@/components/SideTools.vue'
import UToast from '@/components/ui/UToast.vue'

import { prefetchLink } from '@/router'
import { useAppStore, useUserStore } from '@/store'
import { reportVisit } from '@/utils/visit-report'

const appStore = useAppStore()
const userStore = useUserStore()

/*
桌宠是纯装饰, 首屏不需要它: 拆成异步 chunk 后再加载, 入口少解析三个皮肤组件
(猫 / 女孩 / Live2D 壳)。晚到几十毫秒只是宠物晚一点出现, 不挡内容;
挂在入口里则每次打开首页都要先下载解析一份。
*/
const DeskPet = defineAsyncComponent(() => import('@/components/pet/DeskPet.vue'))

const messageRef = ref(null)
const notifyRef = ref(null)

// 悬停 / 聚焦站内链接时预取目标页面的 chunk, 点进去少等一次下载
onMounted(() => {
  document.addEventListener('pointerover', prefetchLink, { passive: true })
  document.addEventListener('focusin', prefetchLink)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerover', prefetchLink)
  document.removeEventListener('focusin', prefetchLink)
})

onMounted(() => {
  // 拦截器已经弹过错误提示, 这里补 catch 只是别留下未捕获的 rejection:
  // 后端短暂不可用时三处初始化请求一起失败, 每次页面加载都会往错误上报里记几条
  appStore.getPageList().catch(err => console.error(err))
  appStore.getBlogInfo().catch(err => console.error(err))
  // getUserInfo 在未登录时直接返回 undefined, 不是 Promise, 不能直接 .catch
  Promise.resolve(userStore.getUserInfo()).catch(err => console.error(err))
  reportVisit()

  // 挂载全局提示
  window.$message = messageRef.value
  window.$notify = notifyRef.value
})

// 禁止右键菜单
// document.addEventListener('contextmenu', e => e.preventDefault())
</script>

<template>
  <!-- 顶部中间的消息提示 -->
  <UToast ref="messageRef" position="top" align="center" :timeout="3000" closeable />
  <!-- 右上方的消息通知 -->
  <UToast ref="notifyRef" position="top" align="right" :timeout="3000" closeable />

  <!-- 键盘用户按第一下 Tab 就能跳过导航, 不用把几十个链接挨个走一遍 -->
  <a href="#main-content" class="skip-link">跳到正文</a>

  <!-- 氛围光: 纯装饰, 在内容之下; 关掉特效时由 CSS 隐藏 -->
  <AmbientLight />
  <!-- 读完文章的庆祝彩带: 由桌宠的 finish 事件触发, 纯装饰 -->
  <ConfettiBurst />
  <!-- 文章页顶部的阅读进度线 -->
  <ReadingProgress />

  <!--
    层级: 氛围光 z-0 < 内容 z-1 < 侧边工具条 z-4 / 桌宠 z-20 / 主题面板 z-30。
    内容层不能压过工具条, 否则它会拦掉悬浮按钮的点击(实测 z-10 时点不到主题按钮)。
  -->
  <div class="relative z-1 h-full w-full flex flex-col">
    <!-- 顶部导航栏 -->
    <AppHeader />
    <!-- 中间内容(包含底部信息): 整站唯一的主内容地标, 页面内部不再嵌 main -->
    <!-- 手机底部导航是固定定位, 主内容留出它的高度, 否则页脚最后一行被盖住 -->
    <main id="main-content" tabindex="-1" class="flex flex-1 flex-col pb-[calc(3.5rem+env(safe-area-inset-bottom))] outline-none lg:pb-0">
      <RouterView v-slot="{ Component, route }">
        <component :is="Component" :key="route.path" />
      </RouterView>
    </main>
  </div>
  <!-- 右下角悬浮工具条: 主题切换 / 回到顶部 -->
  <SideTools />
  <!-- 左下角桌宠: 后台可关, 访客可隐藏 -->
  <DeskPet />
  <!-- 底部音乐播放器: 站长配了歌单才出现 -->
  <MusicPlayer />
  <!-- 手机底部导航: 桌面端隐藏, 顶部导航不受影响 -->
  <MobileBottomNav />
  <!-- 全局弹窗 -->
  <GlobalModal />
</template>
