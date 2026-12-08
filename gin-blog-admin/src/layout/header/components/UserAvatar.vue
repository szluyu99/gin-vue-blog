<script setup>
import { NDropdown } from 'naive-ui'
import { h } from 'vue'
import { useRouter } from 'vue-router'

import { useAuthStore, useUserStore } from '@/store'
import { convertImgUrl } from '@/utils'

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
    <button type="button" class="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 transition-colors hover:bg-primary/10">
      <img :src="convertImgUrl(userStore.avatar)" alt="" class="h-[32px] w-[32px] rounded-full object-cover ring-2 ring-primary/30">
      <span class="max-w-[120px] truncate text-sm lt-sm:hidden">{{ userStore.nickname }}</span>
      <span class="i-mdi:chevron-down op-50" />
    </button>
  </NDropdown>
</template>
