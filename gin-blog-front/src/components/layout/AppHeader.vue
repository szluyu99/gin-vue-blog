<script setup>
import { useWindowScroll, watchThrottled } from '@vueuse/core'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { resetSkipUnsavedGuard, skipUnsavedGuard } from '@/composables/useUnsavedGuard'
import { capabilities } from '@/data'
import { useAppStore, useNotificationStore, useUserStore } from '@/store'
import { avatarUrl, notificationActionText, notificationTarget } from '@/utils'
import { decodeHtml } from '@/utils/html'
import MobileSideBar from './MobileSideBar.vue'

const appStore = useAppStore()
const userStore = useUserStore()
const notificationStore = useNotificationStore()
const router = useRouter()
const route = useRoute()

// 未读数只在登录后才有意义; 退出登录要连列表一起清掉, 否则下一个人登录
// 会先看到上一个人的通知
// 首屏已经按 cookie 拉过一次未读数; 强刷时资料加载完成 (userId '' → 真实 id)
// 不是换账号, 不能再拉一遍。但首屏请求失败、或旧 cookie 失效后被重置时,
// 这次「首屏加载」不算数, 登录后要补拉一次
let fetchedEpoch = null

// allowRetry: 失败后资料若已经回来, 允许立刻补一次; 补的那次再失败就等
// 下一次 userId 变化, 不能无限重试
function refreshUnread(allowRetry = true) {
  const epoch = userStore.authEpoch
  fetchedEpoch = epoch
  notificationStore.fetchUnreadCount().then((ok) => {
    if (ok || fetchedEpoch !== epoch) {
      return
    }
    // 这次没拉到: 首屏失败 / 旧 cookie 被作废, 不能挡住登录后的补拉
    fetchedEpoch = null
    if (allowRetry && userStore.userId && userStore.loggedIn) {
      refreshUnread(false)
    }
  })
}

onMounted(() => {
  if (userStore.loggedIn) {
    refreshUnread()
  }
  document.addEventListener('keydown', onSearchShortcut)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onSearchShortcut)
})

// Ctrl / Cmd + K 打开搜索: 和常见文档站一致, 不用先去点搜索图标。
// 正在输入时也允许: 这是明确的组合键, 不会像单字符快捷键那样打断输入
function onSearchShortcut(e) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    appStore.setSearchFlag(true)
  }
}

watch(() => userStore.userId, (id, prevId) => {
  if (id) {
    if (!prevId && fetchedEpoch === userStore.authEpoch) {
      return
    }
    refreshUnread()
  }
  else {
    fetchedEpoch = null
    notificationStore.reset()
  }
})

// 列表按需拉: 鼠标移上铃铛才请求, 不做轮询
function onBellEnter() {
  notificationStore.fetchList()
}

// 点一条通知: 立即跳到文章里那条评论, 标记已读放后台
//
// 以前先 await 标记已读 (里面还有一次取未读数) 再跳: 弱网下点了铃铛里的通知
// 要等两次往返, 期间页面毫无反应。和通知页的处理保持一致。
function openNotification(item, event) {
  const target = notificationTarget(item)
  // Ctrl / Cmd / Shift+点击仍按浏览器习惯新标签打开; 必须在点击事件里同步
  // window.open, 等请求回来再开会被浏览器当成弹窗拦掉
  const newTab = !!(event?.metaKey || event?.ctrlKey || event?.shiftKey)
  if (newTab && target) {
    window.open(router.resolve(target).href, '_blank', 'noopener,noreferrer')
  }
  if (!item.is_read) {
    // 标记失败不影响跳转, 下次刷新还是未读
    notificationStore.read([item.id]).then((ok) => {
      if (ok) {
        item.is_read = true
      }
    })
  }
  if (newTab) {
    return
  }
  // 评论/文章被删掉时 target 为空, 至少回到通知列表, 不能点了没反应
  router.push(target || '/notifications')
}

// 浏览子菜单里的页面时, 父菜单(发现 / 娱乐)也高亮, 不然看不出自己在哪个栏目
function groupActive(item) {
  return !!item.subMenu?.some(sub => route.path === sub.path || route.path.startsWith(`${sub.path}/`))
}

const menuOptions = [
  { text: '首页', icon: 'i-mdi:home', path: '/' },
  {
    text: '发现',
    icon: 'i-mdi:apple-safari',
    subMenu: [
      { text: '归档', icon: 'i-mdi:archive', path: '/archives' },
      { text: '分类', icon: 'i-mdi:menu', path: '/categories' },
      { text: '标签', icon: 'i-mdi:tag', path: '/tags' },
      // 专栏列表一直存在, 但只有文章卡片上的专栏名能点进来; 发现菜单补一个入口
      { text: '专栏', icon: 'i-mdi:bookshelf', path: '/series' },
    ],
  },
  {
    text: '娱乐',
    icon: 'i-mdi:gamepad-circle',
    subMenu: [
      { text: '说说', icon: 'i-mdi:message-text-outline', path: '/talks' },
      { text: '相册', icon: 'i-mdi:image-multiple-outline', path: '/albums' },
    ],
  },
  { text: '友链', icon: 'i-mdi:vector-link', path: '/links' },
  { text: '关于', icon: 'i-mdi:information-outline', path: '/about' },
  { text: '留言', icon: 'i-mdi:forum', path: '/message' },
]

const barShow = ref(true)

// * 监听 y 效果比添加 scroll 监听器效果更好
// * 节流操作, 效果很好
const { y } = useWindowScroll()
const preY = ref(0) // 记录上一次的 y 滚动距离

// 没有横幅的页面 (搜索、重置密码) 顶端就是浅色内容: 白色透明导航看不清,
// 也不该等滚过 60px 才变深, 直接固定在主题底色上
const plainNav = computed(() => route.meta?.plainNav === true)
const navClass = computed(() => (plainNav.value || y.value > 60) ? 'nav-fixed' : 'nav')

watchThrottled(y, () => {
  if (Math.abs(preY.value - y.value) >= 50) { // 小幅度滚动不进行操作
    barShow.value = (y.value < preY.value)
    preY.value = y.value
  }
}, { throttle: 100 })

async function logout() {
  // 退出后必须离开个人中心: 如果「未保存的修改」确认还能取消, 登录态
  // 已经清掉, 会停在「已登出但页面还在」的半截状态。跳转期间跳过确认,
  // 跳完在 finally 复位
  skipUnsavedGuard()
  try {
    // 连点时只有真正执行那次弹成功提示, 否则会出来两条「退出登录成功」
    if (!await userStore.logout()) {
      return
    }
    if (route.name === 'User') {
      await router.push('/')
    }
    window.$notify?.success('退出登录成功!')
  }
  finally {
    resetSkipUnsavedGuard()
  }
}

// const blogTitle = import.meta.env.VITE_APP_TITLE
</script>

<template>
  <!-- 整块包进 <header>: 读屏能直接跳到 / 跳过导航地标 -->
  <header>
    <!-- 移动端顶部导航栏 -->
    <Transition name="slide-fade" appear>
      <div v-if="barShow" :class="navClass" class="fixed inset-x-0 top-0 z-11 h-[60px] flex items-center justify-between px-4 py-2 lg:hidden">
        <!-- 左上角标题 -->
        <RouterLink to="/" class="text-[18px] font-bold">
          {{ appStore.blogConfig.website_author }}
        </RouterLink>
        <!-- 右上角图标 -->
        <div class="flex items-center gap-1 text-2xl">
          <button
            class="h-10 w-10 inline-flex items-center justify-center rounded-full"
            aria-label="主题设置" title="主题设置" data-theme-toggle
            :aria-expanded="appStore.themePanelFlag"
            @click="appStore.setThemePanelFlag(!appStore.themePanelFlag)"
          >
            <span aria-hidden="true" class="i-mdi:palette-outline" />
          </button>
          <button class="h-10 w-10 inline-flex items-center justify-center rounded-full" aria-label="搜索" aria-keyshortcuts="Control+K Meta+K" @click="appStore.setSearchFlag(true)">
            <span aria-hidden="true" class="i-ic:round-search" />
          </button>
          <button
            class="h-10 w-10 inline-flex items-center justify-center rounded-full"
            aria-label="打开菜单"
            aria-controls="mobile-menu"
            :aria-expanded="appStore.collapsed"
            @click="appStore.setCollapsed(true)"
          >
            <span aria-hidden="true" class="i-ic:sharp-menu" />
          </button>
        </div>
      </div>
    </Transition>
    <!-- 侧边栏 -->
    <MobileSideBar />
    <!-- 电脑端顶部导航栏 -->
    <Transition name="slide-fade" appear>
      <div v-if="barShow" :class="navClass" class="fixed inset-x-0 top-0 z-11 hidden h-[60px] lg:block">
        <div class="h-full flex items-center justify-between px-9">
          <!-- 左上角标题 -->
          <RouterLink to="/" class="text-xl font-bold">
            {{ appStore.blogConfig.website_author }}
          </RouterLink>
          <!-- 右上角菜单 -->
          <nav aria-label="主导航" class="flex items-center space-x-4">
            <!-- 搜索 -->
            <div class="menus-item">
              <button type="button" class="menu-btn flex items-center" aria-label="搜索" aria-keyshortcuts="Control+K Meta+K" title="搜索 (Ctrl / Cmd + K)" @click="appStore.setSearchFlag(true)">
                <span class="i-mdi:magnify text-xl" />
                <span class="ml-1"> 搜索 </span>
              </button>
            </div>
            <div v-for="item of menuOptions" :key="item.text" class="menus-item">
              <!-- 不包含子菜单 -->
              <RouterLink v-if="!item.subMenu" :to="item.path" class="menu-btn flex items-center">
                <span :class="item.icon" class="text-xl" />
                <span class="ml-1"> {{ item.text }} </span>
              </RouterLink>
              <!-- 包含子菜单: 触发按钮要可聚焦, 否则键盘用户打不开下拉 -->
              <template v-else>
                <button type="button" class="menu-btn flex items-center" :class="{ 'text-primary': groupActive(item) }">
                  <span :class="item.icon" class="text-xl" />
                  <span class="mx-1"> {{ item.text }} </span>
                  <span class="i-ep:arrow-down-bold text-xl" />
                </button>
                <ul class="menus-submenu">
                  <RouterLink v-for="sub of item.subMenu" :key="sub.text" :to="sub.path">
                    <div class="flex items-center">
                      <span :class="sub.icon" class="text-xl" />
                      <span class="ml-1"> {{ sub.text }} </span>
                    </div>
                  </RouterLink>
                </ul>
              </template>
            </div>
            <!-- 主题风格 -->
            <div class="menus-item">
              <button
                type="button"
                class="menu-btn flex items-center"
                title="主题设置"
                aria-label="主题设置"
                data-theme-toggle
                :aria-expanded="appStore.themePanelFlag"
                @click="appStore.setThemePanelFlag(!appStore.themePanelFlag)"
              >
                <span class="i-mdi:palette-outline text-xl" />
              </button>
            </div>
            <!-- 明暗切换 -->
            <div class="menus-item">
              <button
                type="button"
                class="menu-btn flex items-center"
                :title="appStore.isDark ? '切换浅色模式' : '切换深色模式'"
                :aria-label="appStore.isDark ? '切换浅色模式' : '切换深色模式'"
                @click="appStore.toggleTheme()"
              >
                <span :class="appStore.isDark ? 'i-mdi:weather-sunny' : 'i-mdi:weather-night'" class="text-xl" />
              </button>
            </div>
            <!-- 站内通知: 未登录没有通知可看, 整块不渲染 -->
            <div v-if="userStore.loggedIn" class="menus-item" @mouseenter="onBellEnter">
              <button
                type="button"
                class="menu-btn relative flex items-center"
                title="站内通知"
                :aria-label="notificationStore.unreadCount
                  ? `站内通知，${notificationStore.unreadCount > 99 ? '99+' : notificationStore.unreadCount} 条未读`
                  : '站内通知'"
                aria-haspopup="true"
                @focus="onBellEnter"
                @click="router.push('/notifications')"
              >
                <span class="i-mdi:bell-outline text-xl" />
                <!-- 未读红点: 数字超过 99 就显示 99+, 否则会把导航栏撑开 -->
                <span
                  v-if="notificationStore.unreadCount"
                  class="absolute h-4 min-w-4 flex items-center justify-center rounded-full bg-accent px-1 text-[10px] text-on-accent -right-2 -top-1"
                >
                  {{ notificationStore.unreadCount > 99 ? '99+' : notificationStore.unreadCount }}
                </span>
              </button>
              <ul class="menus-submenu w-[320px] text-left">
                <li class="flex items-center justify-between border-b border-color-divider px-3 py-2">
                  <span class="text-sm font-bold">站内通知</span>
                  <button
                    v-if="notificationStore.unreadCount"
                    type="button"
                    class="cursor-pointer text-xs text-primary disabled:cursor-not-allowed disabled:opacity-60"
                    :disabled="notificationStore.reading"
                    @click="notificationStore.read()"
                  >
                    {{ notificationStore.reading ? '标记中…' : '全部已读' }}
                  </button>
                </li>
                <li v-if="notificationStore.loading" class="px-3 py-4 text-center text-sm color-muted">
                  加载中...
                </li>
                <li v-else-if="notificationStore.listError" class="px-3 py-4 text-center text-sm color-muted" role="status">
                  通知没加载出来，
                  <button type="button" class="text-primary" @click="notificationStore.fetchList()">
                    点此重试
                  </button>
                </li>
                <li v-else-if="!notificationStore.list.length" class="px-3 py-6 text-center text-sm color-muted">
                  还没有通知
                </li>
                <template v-else>
                  <li v-for="item of notificationStore.list" :key="item.id">
                    <!-- 和通知页一致: 用 role=button 而不是 RouterLink, 这样
                         Ctrl / Cmd / Shift+点击能按浏览器习惯新标签打开; 键盘回车 / 空格也能打开 -->
                    <div
                      role="button"
                      tabindex="0"
                      class="cursor-pointer"
                      :aria-label="`${item.from_nickname || '有人'}${notificationActionText(item.type)}的通知`"
                      @click="openNotification(item, $event)"
                      @keydown.enter.prevent="openNotification(item)"
                      @keydown.space.prevent="openNotification(item)"
                    >
                      <div class="flex gap-2">
                        <img
                          :src="avatarUrl(item.from_avatar)" :alt="item.from_nickname"
                          class="h-8 w-8 shrink-0 rounded-full bg-surface-soft object-cover"
                        >
                        <div class="min-w-0 flex-1">
                          <p class="truncate text-sm">
                            <span class="font-bold">{{ item.from_nickname || '有人' }}</span>
                            {{ notificationActionText(item.type) }}
                          </p>
                          <p class="truncate text-xs color-muted">
                            {{ decodeHtml(item.content) }}
                          </p>
                          <!-- 说说通知没有文章标题: 后端只给文章评论 join 标题, 空字符串不要占一行 -->
                          <p v-if="item.article_title" class="mt-0.5 text-xs color-muted">
                            {{ item.article_title }}
                          </p>
                        </div>
                        <span v-if="!item.is_read" class="mt-1 h-2 w-2 shrink-0 rounded-full bg-accent" />
                      </div>
                    </div>
                  </li>
                </template>
                <!-- 下拉只放最近 10 条, 更多的去通知页翻 -->
                <li class="border-t border-color-divider">
                  <RouterLink to="/notifications" class="block px-3 py-2 text-center text-xs text-primary">
                    查看全部
                  </RouterLink>
                </li>
              </ul>
            </div>
            <!-- 登录: 静态站没有账号体系, 不给入口 -->
            <div v-if="capabilities.auth" class="menus-item">
              <button v-if="!userStore.loggedIn" type="button" class="menu-btn" @click="appStore.setLoginFlag(true)">
                <div class="flex items-center">
                  <span class="i-mdi:account text-xl" />
                  <span class="ml-1"> 登录 </span>
                </div>
              </button>
              <template v-else>
                <!-- 头像原来只是一张 img: 下拉菜单靠 :focus-within 展开, 但它自己
                     不可聚焦, 键盘用户打不开「个人中心 / 退出登录」 -->
                <button type="button" class="menu-btn rounded-full" aria-label="用户菜单" aria-haspopup="true">
                  <img :src="avatarUrl(userStore.avatar)" alt="" class="h-8 w-8 shrink-0 rounded-full bg-surface-soft object-cover">
                </button>
                <ul class="menus-submenu">
                  <RouterLink to="/user">
                    <div class="flex items-center">
                      <span class="i-mdi:account-circle mr-1 text-xl" /> 个人中心
                    </div>
                  </RouterLink>
                  <button type="button" class="submenu-btn" @click="logout">
                    <div class="flex items-center">
                      <span class="i-mdi:logout mr-1 text-xl" /> 退出登录
                    </div>
                  </button>
                </ul>
              </template>
            </div>
          </nav>
        </div>
      </div>
    </Transition>
  </header>
</template>

<style scoped lang="scss">
/* 横幅上: 透明底 + 白字, 加一点文字阴影, 任何封面上都看得清 */
.nav {
  transition: background-color 0.5s, box-shadow 0.5s, color 0.5s;
  color: #fff;
  text-shadow: 0 1px 8px rgb(0 0 0 / 0.35);
  background: transparent !important;
}

/* 滚动后: 风格对应的半透明底 + 毛玻璃, 颜色全部来自 themes.css */
.nav-fixed {
  transition: background-color 0.5s, box-shadow 0.5s, color 0.5s;
  color: var(--c-nav-text);
  background: var(--c-nav-bg) !important;
  -webkit-backdrop-filter: blur(14px) saturate(160%);
  backdrop-filter: blur(14px) saturate(160%);
  box-shadow: 0 1px 0 var(--c-border), 0 8px 24px -16px rgb(0 0 0 / 0.35);
  & .menu-btn:hover {
    color: rgb(var(--c-primary)) !important;
  }
}

.menus-item {
  position: relative;
  display: inline-block;
  a, button {
    transition: color 0.2s, opacity 0.2s;
  }
  // 按钮和下拉面板之间有 10px 间距: 鼠标慢慢往下移时会落进空隙,
  // .menus-item 的 hover 断开, 面板瞬间收起。桥必须挂在不会被裁的父元素上
  // (原来放在面板里, 被面板的 overflow 裁掉, 等于没有)
  &::before {
    position: absolute;
    top: 100%;
    left: 0;
    width: 100%;
    height: 12px;
    content: "";
  }
  .menu-btn {
    position: relative;
    cursor: pointer;
    padding: 4px 2px;
  }
  .menu-btn::after {
    position: absolute;
    bottom: -4px;
    left: 50%;
    width: 0;
    height: 2px;
    border-radius: 2px;
    background-color: rgb(var(--c-primary));
    content: "";
    transition: width 0.25s ease, left 0.25s ease;
  }
  .menu-btn:hover::after,
  .menu-btn.router-link-exact-active::after {
    left: 0;
    width: 100%;
  }
}

// 键盘聚焦到铃铛/登录时也要能展开下拉, 不能只认 hover
.menus-item:hover .menus-submenu,
.menus-item:focus-within .menus-submenu {
  display: block;
}

.menus-submenu {
  position: absolute;
  display: none;
  right: 0;
  width: max-content;
  min-width: 140px;
  margin-top: 10px;
  padding: 6px;
  // 通知下拉最多 10 条, 小窗口下会超出视口底部, 「查看全部」点不到;
  // 面板自己滚动, 不让整页跟着动
  max-height: calc(100vh - 80px);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--c-border);
  border-radius: 14px;
  box-shadow: 0 16px 40px -12px rgb(0 0 0 / 0.35);
  background-color: var(--c-surface);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  animation: submenu 0.22s ease both;
  // 面板底色是 --c-surface, 文字必须自己定成 --c-text:
  // 否则会继承 .nav 的白字(横幅上是白的), 落到白色面板上就看不见了。
  // 原来只给 a 定了颜色, 通知下拉里是 li/p/span, 所以只有那一块是白字
  color: var(--c-text);
  text-shadow: none;

  a, .submenu-btn {
    line-height: 1.8;
    color: var(--c-text) !important;
    text-shadow: none;
    display: block;
    padding: 6px 12px;
    border-radius: 9px;
  }
  a:hover, .submenu-btn:hover {
    background: rgb(var(--c-primary) / 0.12);
    color: rgb(var(--c-primary)) !important;
  }
  .submenu-btn {
    width: 100%;
    text-align: left;
  }
}

@keyframes submenu {
  0% {
    opacity: 0;
    transform: translateY(6px);
  }

  100% {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
