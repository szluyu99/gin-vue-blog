<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'

import { capabilities } from '@/data'
import { useNotificationStore } from '@/store'

/*
手机底部导航

手机上原来只有顶部汉堡菜单, 常看的归档 / 说说 / 相册 / 个人中心都要先展开抽屉。
这里放一条常驻底栏, 五个入口一眼能看到; 桌面端隐藏, 顶部导航保持不变。
*/
const route = useRoute()
const notificationStore = useNotificationStore()

// 手机上顶部导航不显示铃铛: 未读通知数挂在「我的」入口上, 不用点进个人中心才发现
const unreadText = computed(() => {
  const count = notificationStore.unreadCount
  if (!count) {
    return ''
  }
  return count > 99 ? '99+' : String(count)
})

const items = computed(() => [
  { text: '首页', icon: 'i-mdi:home-variant-outline', path: '/', match: ['Home', 'Article', 'CategoryArticles', 'TagArticles'] },
  { text: '归档', icon: 'i-mdi:archive-outline', path: '/archives', match: ['Archive', 'Category', 'Tag', 'Series'] },
  { text: '说说', icon: 'i-mdi:message-text-outline', path: '/talks', match: ['Talk', 'TalkDetail'] },
  { text: '相册', icon: 'i-mdi:image-multiple-outline', path: '/albums', match: ['Album'] },
  // 静态站没有账号, 「我的」换成只存在本地的稍后读
  capabilities.auth
    ? { text: '我的', icon: 'i-mdi:account-outline', path: '/user', match: ['User', 'MyComments', 'MyLikes', 'Notification', 'ResetPassword'] }
    : { text: '稍后读', icon: 'i-mdi:bookmark-outline', path: '/later', match: ['ReadLater'] },
])

// 文章详情 / 说说详情这类子页面也把对应的一级入口点亮
const activePath = computed(() => {
  const active = items.value.find(item => item.match.includes(route.name))
  return active?.path ?? ''
})
</script>

<template>
  <nav
    aria-label="底部导航"
    class="mobile-bottom-nav fixed inset-x-0 bottom-0 z-12 flex border-t border-color-divider bg-surface/95 backdrop-blur-md lg:hidden"
  >
    <RouterLink
      v-for="item of items"
      :key="item.path"
      :to="item.path"
      class="flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-xs transition-colors"
      :class="activePath === item.path ? 'text-primary font-bold' : 'color-muted hover:text-main'"
      :aria-current="activePath === item.path ? 'page' : undefined"
      :aria-label="item.path === '/user' && unreadText
        ? `${item.text}，${unreadText} 条未读通知`
        : undefined"
    >
      <span
        class="nav-icon relative h-7 w-11 flex items-center justify-center rounded-full transition-colors duration-300"
        :class="activePath === item.path ? 'bg-primary/12' : ''"
        :data-active="activePath === item.path ? 'true' : undefined"
      >
        <span
          :class="[item.icon, activePath === item.path && '-translate-y-0.5 scale-110']"
          class="text-xl transition-transform duration-300"
          aria-hidden="true"
        />
        <span
          v-if="item.path === '/user' && unreadText"
          class="absolute h-4 min-w-4 flex items-center justify-center rounded-full bg-accent px-1 text-[10px] text-on-accent -right-2 -top-1"
          aria-hidden="true"
        >
          {{ unreadText }}
        </span>
      </span>
      <span>{{ item.text }}</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
/* 给 iPhone 底部手势条留出安全区, 不然最后一行文字会被盖住 */
.mobile-bottom-nav {
  padding-bottom: env(safe-area-inset-bottom);
}
</style>
