<script setup>
import { onMounted, ref } from 'vue'

import AppHeader from '@/components/layout/AppHeader.vue'
import GlobalModal from '@/components/modal/index.vue'
import DeskPet from '@/components/pet/DeskPet.vue'
import SideTools from '@/components/SideTools.vue'
import UToast from '@/components/ui/UToast.vue'

import { useAppStore, useUserStore } from '@/store'
import { reportVisit } from '@/utils/visit-report'

const appStore = useAppStore()
const userStore = useUserStore()

const messageRef = ref(null)
const notifyRef = ref(null)

onMounted(() => {
  appStore.getPageList()
  appStore.getBlogInfo()
  userStore.getUserInfo()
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

  <div class="h-full w-full flex flex-col">
    <!-- 顶部导航栏 -->
    <AppHeader />
    <!-- 中间内容(包含底部信息): 整站唯一的主内容地标, 页面内部不再嵌 main -->
    <main id="main-content" tabindex="-1" class="flex flex-1 flex-col outline-none">
      <RouterView v-slot="{ Component, route }">
        <component :is="Component" :key="route.path" />
      </RouterView>
    </main>
  </div>
  <!-- 右下角悬浮工具条: 主题切换 / 回到顶部 -->
  <SideTools />
  <!-- 左下角桌宠: 后台可关, 访客可隐藏 -->
  <DeskPet />
  <!-- 全局弹窗 -->
  <GlobalModal />
</template>
