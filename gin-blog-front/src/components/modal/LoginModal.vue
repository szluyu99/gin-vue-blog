<script setup>
import { computed, ref, watch } from 'vue'

import api from '@/api'
import UModal from '@/components/ui/UModal.vue'
import { useAppStore, useUserStore } from '@/store'
import { isCapsLockOn } from '@/utils/capsLock'
import { FIELD_LIMITS } from '@/utils/limits'

const userStore = useUserStore()
const appStore = useAppStore()

const registerFlag = computed({
  get: () => appStore.registerFlag,
  set: val => appStore.setRegisterFlag(val),
})

const loginFlag = computed({
  get: () => appStore.loginFlag,
  set: val => appStore.setLoginFlag(val),
})

const form = ref({
  username: userStore.lastUsername || '',
  password: '',
})

// 密码默认隐藏, 给一个「显示 / 隐藏」切换: 手机上输错看不见, 只能删掉重来
const showPassword = ref(false)

// 密码框开着大写锁定: 用户看不到输入内容, 只会看到「密码错误」, 给一句提示
const capsLock = ref(false)

/*
每次打开登录框都重新填一次用户名, 优先级: 刚注册的邮箱 > 上次登录成功的用户名 > 空

密码一律不填也不存。用户名是刚注册 / 登录成功过才有, 没成功过的话
prefillUsername 只活在内存里, 刷新就是空的 —— 不会再出现写死的示例账号。
*/
// immediate: 弹窗是 flag 先置 true 再挂载的, 第一次打开时 watch 还没建立,
// 不加 immediate 就不会回填上次登录的用户名
watch(loginFlag, (open) => {
  if (!open) {
    // 没登录就关掉了: 放弃「登录后补做」的动作, 免得以后一次登录突然点赞
    appStore.clearAfterLogin()
    return
  }
  form.value = {
    username: appStore.prefillUsername || userStore.lastUsername || '',
    password: '',
  }
  // 关闭再打开时回到隐藏状态, 不把上次「显示密码」的选择带过来
  showPassword.value = false
  capsLock.value = false
}, { immediate: true })

// 登录中: 连点「登录」以前会发出两次请求, 第二次带着已经被换掉的旧凭据
const loggingIn = ref(false)

// 登录
async function handleLogin() {
  if (loggingIn.value) {
    return
  }
  const { username, password } = form.value
  if (!username || !password) {
    window.$message?.warning('请输入用户名和密码')
    return
  }

  loggingIn.value = true
  try {
    await api.login({ username, password })
    window.$notify?.success('登录成功!')
    // 凭据是后端下发的 HttpOnly cookie, 前端只记一个登录标记
    userStore.setLoggedIn()
    // 登录成功就记住用户名, 放在 getUserInfo 之前:
    // 拉用户信息失败也不该让这次成功的登录白记一次
    userStore.setLastUsername(username)
    appStore.setPrefillUsername('')
    // 资料请求失败不能挡住登录收尾: 登录接口已经成功、cookie 也下发了,
    // 卡在登录框里用户会以为没登录成功, 再登一次更乱
    try {
      await userStore.getUserInfo({ silent: true })
    }
    catch (err) {
      console.error(err)
    }
    // 清空表单: 密码不留
    form.value = { username, password: '' }
    // 未登录时点过点赞 / 收藏: 登录完成后再补做一次
    appStore.runAfterLogin()
    loginFlag.value = false
  }
  catch (err) {
    // 失败提示由 http 拦截器统一弹出, 这里只需要不留下未捕获的 rejection
    console.error(err)
  }
  finally {
    loggingIn.value = false
  }
  // 腾讯滑块验证码曾经在这里接入 (index.html 里引入 TCaptcha.js, VITE_USE_CAPTCHA 控制开关),
  // 依赖的 AppID 是原作者的, 已随 assets/config.js 一起删掉, 需要时自己配 env 再接回来。
}

// 立即注册
function openRegister() {
  registerFlag.value = true
  loginFlag.value = false
}

// 忘记密码: 换成找回密码弹窗
function openForget() {
  appStore.setForgotFlag(true)
  loginFlag.value = false
}
</script>

<template>
  <UModal v-model="loginFlag" aria-label="登录" :width="480">
    <div class="mx-2 my-1">
      <div class="mb-4 text-xl font-bold">
        登录
      </div>
      <!-- 用 form 包住输入框和按钮: 在密码框里按回车就能登录,
           浏览器的密码管理器也能把整组当一次登录提交 -->
      <form class="my-7 space-y-4" novalidate @submit.prevent="handleLogin">
        <label class="flex items-center">
          <span class="mr-4 inline-block w-16 text-right"> 用户名 </span>
          <input
            v-model="form.username" required :maxlength="FIELD_LIMITS.username" placeholder="用户名" autocomplete="username"
            class="block w-full border-0 rounded-md p-2 text-main shadow-sm outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-emerald"
          >
        </label>
        <label class="flex items-center">
          <span class="mr-4 inline-block w-16 text-right"> 密码 </span>
          <div class="relative w-full">
            <input
              v-model="form.password" :type="showPassword ? 'text' : 'password'" :maxlength="FIELD_LIMITS.password"
              placeholder="密码" autocomplete="current-password"
              class="block w-full border-0 rounded-md p-2 pr-10 text-main shadow-sm outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-emerald"
              @keydown="capsLock = isCapsLockOn($event)"
              @keyup="capsLock = isCapsLockOn($event)"
              @blur="capsLock = false"
            >
            <button
              type="button"
              class="absolute inset-y-0 right-1 flex items-center px-2 text-muted transition-colors hover:text-main"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              :aria-pressed="showPassword"
              @click.prevent="showPassword = !showPassword"
            >
              <span :class="showPassword ? 'i-mdi:eye-off-outline' : 'i-mdi:eye-outline'" class="text-lg" aria-hidden="true" />
            </button>
            <!-- 绝对定位放在输入框下方, 不撑开下一行的间距 -->
            <p
              v-if="capsLock"
              class="absolute left-1 top-full mt-1 text-xs text-amber-600 dark:text-amber-400"
              role="status"
            >
              大写锁定已开启
            </p>
          </div>
        </label>
        <div class="my-2 text-center">
          <button
            type="submit"
            class="w-full rounded-lg bg-primary py-2 text-on-primary disabled:cursor-not-allowed disabled:opacity-60 hover:brightness-95"
            :disabled="loggingIn"
          >
            {{ loggingIn ? '登录中…' : '登录' }}
          </button>
        </div>
      </form>
      <div class="my-2 text-center">
        <div class="mt-4 flex justify-between">
          <button type="button" @click="openRegister">
            立即注册
          </button>
          <button type="button" @click="openForget">
            忘记密码？
          </button>
        </div>
      <!-- TODO: 第三方登录 -->
      <!-- <div text-center text-10 color="#aaa">
          社交帐号登录
        </div> -->
      </div>
    </div>
  </UModal>
</template>
