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
import { isImeComposing } from '@/utils/ime'
import { FIELD_LIMITS } from '@/utils/limits'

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

async function handleLogin(event) {
  // 用户名框里用中文输入法时, 组词回车不能直接提交登录
  if (isImeComposing(event)) {
    return
  }
  // 连点登录 / 密码框连按回车: 请求在途时的第二次直接忽略,
  // 否则会发两次登录、弹两次「登录成功」
  if (loading.value) {
    return
  }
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
      // 菜单接口失败时 addDynamicRoutes 返回 false 且不 reject: 不能再往下
      // 报登录成功, 否则跳过去是一个没有动态路由的 404 首页
      if (!await addDynamicRoutes()) {
        throw new Error('加载菜单失败')
      }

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
    catch (err) {
      // 登录流程没走完 (资料 / 菜单加载失败): 清掉登录标记, 否则 /login 会被
      // 守卫当成「已登录」弹回一个 404 首页, 用户既进不去也退不出。
      // 接口错误拦截器已经弹过提示, 这里只兜菜单失败后的状态
      if (authStore.loggedIn) {
        authStore.resetLoginState()
      }
      console.error(err)
    }
    finally {
      loading.value = false
    }
  }

  doLogin(username, password)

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
  <AppPage class="login-page relative overflow-hidden">
    <!-- 背景: 主色渐变 + 两团模糊光斑, 换主色时一起变 -->
    <div class="login-blob left-[-120px] top-[-120px]" aria-hidden="true" />
    <div class="login-blob bottom-[-160px] right-[-100px] op-60 h-[420px]! w-[420px]!" aria-hidden="true" />

    <main class="relative m-auto max-w-[860px] w-full flex overflow-hidden rounded-[20px] shadow-2xl">
      <!-- 左侧品牌区, 窄屏隐藏 -->
      <div class="bg-brand relative hidden w-[400px] flex-col justify-between p-9 text-white md:flex">
        <div class="flex items-center gap-2.5">
          <div class="h-[40px] w-[40px] flex items-center justify-center rounded-xl bg-white/20">
            <img src="/image/logo.svg" alt="" class="h-[28px] w-[28px] brightness-0 invert">
          </div>
          <span class="text-lg font-bold tracking-wide">{{ title }}</span>
        </div>
        <img src="/image/login_banner.webp" class="mx-auto w-[86%] drop-shadow-xl" alt="">
        <div>
          <p class="text-xl font-semibold">
            欢迎回来
          </p>
          <p class="mt-1 text-sm op-80">
            文章、评论、用户和站点配置都在这里管理
          </p>
        </div>
      </div>

      <!-- 右侧表单 -->
      <form class="login-card flex flex-1 flex-col justify-center px-8 py-10 space-y-5 sm:px-12" @submit.prevent="handleLogin">
        <div class="md:hidden">
          <div class="bg-brand mb-3 h-[44px] w-[44px] flex items-center justify-center rounded-xl">
            <img src="/image/logo.svg" alt="" class="h-[30px] w-[30px] brightness-0 invert">
          </div>
        </div>
        <div>
          <h1 class="text-2xl font-bold">
            登录 {{ title }}
          </h1>
          <p class="text-subtle mt-1 text-sm">
            请输入管理员账号
          </p>
        </div>
        <NInput
          v-model:value="loginForm.username"
          size="large"
          autofocus
          placeholder="用户名"
          :maxlength="FIELD_LIMITS.username"
          :input-props="{ 'autocomplete': 'username', 'aria-label': '用户名' }"
        >
          <template #prefix>
            <span class="i-mdi:account-outline op-50" />
          </template>
        </NInput>
        <NInput
          v-model:value="loginForm.password"
          size="large"
          type="password"
          show-password-on="mousedown"
          placeholder="密码"
          :maxlength="FIELD_LIMITS.password"
          :input-props="{ 'autocomplete': 'current-password', 'aria-label': '密码' }"
          @keydown.enter="handleLogin"
        >
          <template #prefix>
            <span class="i-mdi:lock-outline op-50" />
          </template>
        </NInput>
        <NCheckbox
          :checked="isRemember"
          label="记住我"
          :on-update:checked="(val) => (isRemember = val)"
        />
        <NButton
          class="h-[46px] w-full"
          type="primary"
          size="large"
          :loading="loading"
          @click="handleLogin"
        >
          登录
        </NButton>
      </form>
    </main>
  </AppPage>
</template>

<style scoped>
.login-page {
  background:
    radial-gradient(1000px 600px at 0% 0%, rgb(var(--primary-rgb) / 0.22), transparent 60%),
    radial-gradient(900px 600px at 100% 100%, rgb(var(--primary-rgb) / 0.16), transparent 60%),
    var(--body-color, #f4f6fa);
}

.login-blob {
  position: absolute;
  width: 360px;
  height: 360px;
  border-radius: 999px;
  background: rgb(var(--primary-rgb) / 0.35);
  filter: blur(80px);
  pointer-events: none;
}

.login-card {
  background: var(--app-glass);
  -webkit-backdrop-filter: blur(16px) saturate(140%);
  backdrop-filter: blur(16px) saturate(140%);
}
</style>
