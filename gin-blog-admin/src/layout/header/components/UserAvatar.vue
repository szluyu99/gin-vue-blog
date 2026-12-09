<script setup>
import { NDropdown } from 'naive-ui'
import { h } from 'vue'
import { useRouter } from 'vue-router'

import { useAuthStore, useUserStore } from '@/store'

const userStore = useUserStore()
const authStore = useAuthStore()
const router = useRouter()

const options = [
  {
    label: '个人中心',
    key: 'profile',
    icon: () => h('i', { class: 'i-mdi:account' }),
  },
  {
    label: '退出登录',
    key: 'logout',
    icon: () => h('i', { class: 'i-mdi:exit-to-app' }),
  },
]

function handleSelect(key) {
  if (key === 'logout') {
    window.$dialog.confirm({
      title: '提示',
      type: 'info',
      content: '确认退出？',
      confirm() {
        authStore.logout()
      },
    })
  }
  else if (key === 'profile') {
    router.push('/profile')
  }
}
</script>

<template>
  <NDropdown :options="options" @select="handleSelect">
    <!-- 窄屏昵称会隐藏, 按钮上要自己带可访问名称, 否则读屏只听到一个无名按钮 -->
    <button type="button" aria-label="账户菜单" class="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 transition-colors hover:bg-primary/10">
      <!-- userStore.avatar 已经是展示用地址(空头像时是占位图), 不能再转换一次,
           否则 data: 占位图会被拼成 /data:... 的坏链 -->
      <img :src="userStore.avatar" alt="" class="h-[32px] w-[32px] rounded-full object-cover ring-2 ring-primary/30">
      <span class="max-w-[120px] truncate text-sm lt-sm:hidden">{{ userStore.nickname }}</span>
      <span class="i-mdi:chevron-down op-50" />
    </button>
  </NDropdown>
</template>
