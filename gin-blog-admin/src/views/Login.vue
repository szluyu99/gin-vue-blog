<script setup>
import { useStorage } from '@vueuse/core'
import { NButton, NCheckbox, NInput } from 'naive-ui'
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'

import AppPage from '@/components/common/AppPage.vue'
import { addDynamicRoutes } from '@/router'
import { useAuthStore, useUserStore } from '@/store'
import { getLocal, removeLocal, setLocal } from '@/utils'

const title = import.meta.env.VITE_TITLE // 环境变量中读取

const userStore = useUserStore()
const authStore = useAuthStore()

const router = useRouter()
const { query } = useRoute()

/*
  Mock 模式(GitHub Pages 演示站)预填演示账号, 真实部署留空

  演示站没有后端, 随便什么账号都能登进去, 预填是为了让访客少输两下;
  但连了真后端时预填账号/密码等于把凭据写在页面上, 所以只在 mock 下给。
*/
const isMock = import.meta.env.VITE_USE_MOCK === 'true'

const loginForm = reactive({
  username: isMock ? 'guest' : '',
  password: isMock ? '123456' : '',
})

initLoginInfo()

// 从 localStorage 中获取记住的用户名
function initLoginInfo() {
  const localLoginInfo = getLocal('loginInfo')
  if (localLoginInfo) {
    loginForm.username = localLoginInfo.username || ''
    // 旧版本把密码也存了进来; 读到就顺手清掉, 不在浏览器里留明文口令
    if (localLoginInfo.password) {
      setLocal('loginInfo', { username: loginForm.username })
    }
  }
}

// Reactive LocalStorage/SessionStorage - vueuse
const isRemember = useStorage('isRemember', false)
const loading = ref(false)

async function handleLogin() {
  const { username, password } = loginForm
  if (!username || !password) {
    $message.warning('请输入用户名和密码')
    return
  }

  const doLogin = async (username, password) => {
    loading.value = true

    // 登录接口
    try {
      await api.login({ username, password })
      // 登录成功后端会下发 HttpOnly cookie; 前端只记登录标记
      authStore.setLoggedIn()

      await userStore.getUserInfo()
      await addDynamicRoutes()

      // isRemember 是 useStorage 返回的 Ref, 必须取 .value:
      // 直接判断 Ref 恒为真, 取消勾选也会写进 localStorage。
      // 只记用户名, 密码不落盘 —— 浏览器里留明文口令比省一次输入危险得多
      isRemember.value ? setLocal('loginInfo', { username }) : removeLocal('loginInfo')
      $message.success('登录成功')

      // 页面跳转: 根据 URL 中的 redirect 进行跳转
      if (query.redirect) {
        const path = query.redirect
        Reflect.deleteProperty(query, 'redirect') // 从对象身上删除属性
        router.push({ path, query })
      }
      else {
        router.push('/')
      }
    }
    finally {
      loading.value = false
    }
  }

  // doLogin 里只有 try/finally, 失败时的 rejection 需要在这里兜住
  doLogin(username, password).catch(err => console.error(err))

  // 判断是否需要验证码
  // if (JSON.parse(import.meta.env.VITE_USE_CAPTCHA)) {
  //   // 腾讯滑块验证码 (在 index.html 中引入 js 文件)
  //   const captcha = new TencentCaptcha(config.TENCENT_CAPTCHA, async res => res.ret === 0 && doLogin(username, password))
  //   captcha.show()
  // }
  // else {
  // doLogin(username, password)
  // }
}
</script>

<template>
  <!-- FIXME: 使用 style="background-image: url(/image/login_bg.webp);" 不生效, 需要写到 style 里的 class 中 -->
  <AppPage class="backgroundImg bg-cover">
    <div style="transform: translateY(25px)" class="m-auto max-w-[700px] min-w-[345px] flex items-center justify-center rounded-2 bg-white bg-opacity-60 p-4 shadow">
      <div class="hidden w-[380px] px-5 py-9 md:block">
        <img src="/image/login_banner.webp" class="w-full" alt="login_banner">
      </div>

      <div class="w-[320px] flex flex-col px-4 py-9 space-y-5.5">
        <h5 class="flex items-center justify-center text-2xl text-gray font-normal">
          <img src="/image/logo.svg" alt="logo" class="mr-2 h-[50px] w-[50px]">
          <span> {{ title }} </span>
        </h5>
        <NInput
          v-model:value="loginForm.username"
          class="h-[50px] items-center pl-2"
          autofocus
          placeholder="用户名"
          :maxlength="20"
        />
        <NInput
          v-model:value="loginForm.password"
          class="h-[50px] items-center pl-2"
          type="password"
          show-password-on="mousedown"
          placeholder="密码"
          :maxlength="20"
          @keydown.enter="handleLogin"
        />
        <NCheckbox
          :checked="isRemember"
          label="记住我"
          :on-update:checked="(val) => (isRemember = val)"
        />
        <NButton
          class="h-[50px] w-full rounded-5"
          type="primary"
          :loading="loading"
          @click="handleLogin"
        >
          登录
        </NButton>
      </div>
    </div>
  </AppPage>
</template>

<style scoped>
.backgroundImg{
  background-image: url(/image/login_bg.webp);
}
</style>
