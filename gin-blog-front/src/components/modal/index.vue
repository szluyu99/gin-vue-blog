<script setup>
import { onMounted, reactive, watchEffect } from 'vue'

import { useAppStore } from '@/store'
import { lazyComponent } from '@/utils/lazy-component'

/*
全局弹窗按需加载

以前四个弹窗在入口里直接 import, 搜索弹窗又带着 DOMPurify (~70KB),
首页什么都没点也要先下载解析这些代码。现在第一次打开时才挂载对应组件,
挂上之后就一直留着, 关闭动画、Esc、焦点归还都和以前一样。
空闲时预取一次 chunk, 真正点开时基本不用等网络。
发版后旧标签页里的 chunk 已经不存在, 点开时会走 lazyComponent 的
chunk 错误处理刷新, 不再是一点反应都没有。
*/
const loaders = {
  search: () => import('@/components/modal/SearchModal.vue'),
  login: () => import('@/components/modal/LoginModal.vue'),
  register: () => import('@/components/modal/RegisterModal.vue'),
  forgot: () => import('@/components/modal/ForgotPasswordModal.vue'),
}

const SearchModal = lazyComponent(loaders.search)
const LoginModal = lazyComponent(loaders.login)
const RegisterModal = lazyComponent(loaders.register)
const ForgotPasswordModal = lazyComponent(loaders.forgot)

const appStore = useAppStore()
const mounted = reactive({ search: false, login: false, register: false, forgot: false })

watchEffect(() => {
  if (appStore.searchFlag)
    mounted.search = true
  if (appStore.loginFlag)
    mounted.login = true
  if (appStore.registerFlag)
    mounted.register = true
  if (appStore.forgotFlag)
    mounted.forgot = true
})

onMounted(() => {
  const idle = window.requestIdleCallback ?? (fn => setTimeout(fn, 2000))
  idle(() => Object.values(loaders).forEach(load => load().catch(() => {})))
})
</script>

<template>
  <!-- 搜索窗口 -->
  <SearchModal v-if="mounted.search" />
  <!-- 登录窗口 -->
  <LoginModal v-if="mounted.login" />
  <!-- 注册窗口 -->
  <RegisterModal v-if="mounted.register" />
  <!-- 找回密码窗口 -->
  <ForgotPasswordModal v-if="mounted.forgot" />
</template>
