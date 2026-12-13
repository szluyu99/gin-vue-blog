<script setup>
import { storeToRefs } from 'pinia'

import { useRoute, useRouter } from 'vue-router'

import UDrawer from '@/components/ui/UDrawer.vue'
import { resetSkipUnsavedGuard, skipUnsavedGuard } from '@/composables/useUnsavedGuard'
import { capabilities } from '@/data'
import { useAppStore, useNotificationStore, useUserStore } from '@/store'
import { avatarUrl } from '@/utils'

const { collapsed, blogConfig, articleCount, categoryCount, tagCount } = storeToRefs(useAppStore())

const [route, router] = [useRoute(), useRouter()]
const [userStore, appStore] = [useUserStore(), useAppStore()]
// 未读数由 AppHeader 挂载时拉取, 这里只读
const notificationStore = useNotificationStore()

const menuOptions = [
  { text: '首页', icon: 'i-mdi:home', path: '/' },
  { text: '归档', icon: 'i-mdi:archive', path: '/archives' },
  { text: '分类', icon: 'i-mdi:menu', path: '/categories' },
  { text: '标签', icon: 'i-mdi:tag', path: '/tags' },
  { text: '专栏', icon: 'i-mdi:bookshelf', path: '/series' },
  { text: '说说', icon: 'i-mdi:message-text-outline', path: '/talks' },
  { text: '相册', icon: 'i-mdi:image-multiple-outline', path: '/albums' },
  { text: '友链', icon: 'i-mdi:vector-link', path: '/links' },
  { text: '关于', icon: 'i-mdi:information-outline', path: '/about' },
  { text: '留言', icon: 'i-mdi:forum', path: '/message' },
]

// 手机上登录框和侧边栏同时开着, 关掉登录框后侧边栏还留在原地;
// 点登录先把侧边栏收起来, 登录完整页回到内容
function openLogin() {
  appStore.setCollapsed(false)
  appStore.setLoginFlag(true)
}

async function logout() {
  appStore.setCollapsed(false)
  // 退出后必须离开个人中心: 未保存确认如果还能取消, 会停在「已登出但
  // 页面还在」; 跳转期间跳过确认, 跳完复位
  skipUnsavedGuard()
  try {
    // 连点时只有真正执行那次弹成功提示
    if (!await userStore.logout()) {
      return
    }
    if (route.name === 'User') { // 如果在个人信息页登出则回到首页
      await router.push('/')
    }
    window.$notify?.success('退出登录成功！')
  }
  finally {
    resetSkipUnsavedGuard()
  }
}
</script>

<template>
  <UDrawer id="mobile-menu" v-model="collapsed" aria-label="站点菜单" placement="right" :width="250">
    <div class="mx-5">
      <div class="pt-4 text-center space-y-3">
        <div class="flex justify-center">
          <img :src="avatarUrl(blogConfig.website_avatar, 320)" class="h-20 w-20 shrink-0 rounded-full bg-surface-soft object-cover" alt="作者头像">
        </div>
        <!-- 头像和介绍 -->
        <div class="space-y-1">
          <p class="text-lg">
            {{ blogConfig.website_author }}
          </p>
          <p class="text-sm">
            {{ blogConfig.website_intro }}
          </p>
        </div>
        <!-- 博客信息 -->
        <div class="flex justify-center text-sm">
          <RouterLink to="/archives" class="flex-1" @click="appStore.setCollapsed(false)">
            <p> 文章 </p>
            <p> {{ articleCount }} </p>
          </RouterLink>
          <RouterLink to="/categories" class="flex-1" @click="appStore.setCollapsed(false)">
            <p> 分类 </p>
            <p> {{ categoryCount }} </p>
          </RouterLink>
          <RouterLink to="/tags" class="flex-1" @click="appStore.setCollapsed(false)">
            <p> 标签 </p>
            <p> {{ tagCount }} </p>
          </RouterLink>
        </div>
      </div>
      <!-- 分隔线 -->
      <hr class="my-4 border-2 border-color-divider border-dashed">
      <!-- 菜单 -->
      <div v-for="item of menuOptions" :key="item.text" class="m-2 p-1">
        <RouterLink :to="item.path" class="flex items-center" @click="appStore.setCollapsed(false)">
          <span :class="item.icon" class="text-lg" />
          <span class="ml-5"> {{ item.text }} </span>
        </RouterLink>
      </div>
      <!-- 登录: 静态站没有账号体系, 不给入口 -->
      <div v-if="capabilities.auth">
        <template v-if="!userStore.loggedIn">
          <div class="m-2">
            <button type="button" class="w-full flex items-center p-1 text-left" @click="openLogin">
              <span class="i-mdi:account text-lg" />
              <span class="ml-5"> 登录 </span>
            </button>
          </div>
        </template>
        <template v-else>
          <!-- 窄屏没有头部铃铛, 通知入口放在侧边栏里 -->
          <RouterLink to="/notifications" class="m-2 flex items-center p-1" @click="appStore.setCollapsed(false)">
            <span class="i-mdi:bell-outline text-lg" />
            <span class="ml-5"> 站内通知 </span>
            <span
              v-if="notificationStore.unreadCount"
              class="ml-2 h-4 min-w-4 flex items-center justify-center rounded-full bg-accent px-1 text-[10px] text-on-accent"
            >
              {{ notificationStore.unreadCount > 99 ? '99+' : notificationStore.unreadCount }}
            </span>
          </RouterLink>
          <RouterLink to="/user" class="m-2 flex items-center p-1" @click="appStore.setCollapsed(false)">
            <span class="i-mdi:account-circle text-lg" />
            <span class="ml-5"> 个人中心 </span>
          </RouterLink>
          <div class="m-2">
            <button type="button" class="w-full flex items-center p-1 text-left" @click="logout">
              <span class="i-mdi:logout text-lg" />
              <span class="ml-5"> 退出登录 </span>
            </button>
          </div>
        </template>
      </div>
    </div>
  </UDrawer>
</template>
