<script setup>
import { computed, ref, watch } from 'vue'
import api from '@/api'

import UModal from '@/components/ui/UModal.vue'
import { useAppStore } from '@/store'
import { isCapsLockOn } from '@/utils/capsLock'
import { FIELD_LIMITS } from '@/utils/limits'

const appStore = useAppStore()

const registerFlag = computed({
  get: () => appStore.registerFlag,
  set: val => appStore.setRegisterFlag(val),
})

const form = ref({
  email: '', // 修改为 email
  password: '',
})

// 注册中: 连点「注册」以前会重复建号 / 第二次报"邮箱已存在"
const registering = ref(false)

// 密码默认隐藏, 给一个「显示 / 隐藏」切换: 手机上输错看不见, 只能删掉重来
const showPassword = ref(false)

// 密码框开着大写锁定: 用户看不到输入内容, 只会看到「密码错误」, 给一句提示
const capsLock = ref(false)

// 每次打开都清空: 不重置的话关闭后重新打开还留着上一个人填的邮箱和密码,
// 共用浏览器时会泄露, 点「注册」还会直接拿那个密码建号
// immediate: 和其余弹窗一致, flag 先置 true 再挂载本组件, 第一次打开也要跑一次
watch(registerFlag, (open) => {
  if (!open) {
    return
  }
  form.value = { email: '', password: '' }
  // 关闭再打开时回到隐藏状态
  showPassword.value = false
  capsLock.value = false
}, { immediate: true })

// 只排除明显的非邮箱: local part 允许 . / +, 域名允许多级, TLD 不限制 2-4 位。
// 原来的正则把 john.doe@example.com、user+tag@example.com、user@mail.example.com
// 都判成非法, 这些地址后端和 mail.ParseAddress 都接受。
// 不用正则是为了避免两边 [^\s@]+ 的首尾重叠触发 ReDoS 检查
function isEmailLike(value) {
  if (!value || /\s/.test(value)) {
    return false
  }
  const at = value.indexOf('@')
  if (at <= 0 || at !== value.lastIndexOf('@')) {
    return false
  }
  const domain = value.slice(at + 1)
  return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.')
}

// 注册
async function handleRegister() {
  if (registering.value) {
    return
  }
  const { email, password } = form.value

  // 只排除明显的非邮箱: local part 允许 . / +, 域名允许多级, TLD 不限制 2-4 位。
  // 原来的正则把 john.doe@example.com、user+tag@example.com、user@mail.example.com
  // 都判成非法, 这些地址后端和 mail.ParseAddress 都接受
  if (!isEmailLike(email)) {
    window.$message?.warning('请输入正确的邮箱格式')
    return
  }

  if (!password) {
    window.$message?.warning('请输入密码')
    return
  }

  // 发送注册请求
  // 后端 Captcha.SendEmail 为 false, 注册即建号, 不再发验证邮件
  registering.value = true
  try {
    await api.register({ email, password })
  }
  catch {
    return // 失败提示由 http 拦截器统一弹出
  }
  finally {
    registering.value = false
  }
  window.$message?.success('注册成功, 请登录')
  form.value = { email: '', password: '' }
  // 刚注册的邮箱带给登录框填上, 免得再输一遍
  appStore.setPrefillUsername(email)
  openLogin()
}

// 登录
function openLogin() {
  appStore.setRegisterFlag(false)
  appStore.setLoginFlag(true)
}
</script>

<template>
  <UModal v-model="registerFlag" aria-label="注册" :width="480">
    <div class="mx-2 my-1">
      <div class="mb-4 text-xl font-bold">
        注册
      </div>
      <!-- 和登录框一样用 form: 填完密码按回车就能注册 -->
      <form class="my-7 space-y-4" novalidate @submit.prevent="handleRegister">
        <label class="flex items-center">
          <span class="mr-4 inline-block w-16 text-right"> 邮箱 </span>
          <input
            v-model="form.email" required :maxlength="FIELD_LIMITS.username" placeholder="请输入邮箱地址" autocomplete="email"
            class="block w-full border-0 rounded-md p-2 text-main shadow-sm outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-emerald"
          >
        </label>
        <label class="flex items-center">
          <span class="mr-4 inline-block w-16 text-right"> 密码 </span>
          <div class="relative w-full">
            <input
              v-model="form.password" required :type="showPassword ? 'text' : 'password'" :maxlength="FIELD_LIMITS.password"
              placeholder="请输入密码" autocomplete="new-password"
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
            class="w-full rounded bg-accent py-2 text-on-accent disabled:cursor-not-allowed disabled:opacity-60 hover:brightness-105"
            :disabled="registering"
          >
            {{ registering ? '注册中…' : '注册' }}
          </button>
        </div>
      </form>
      <div class="my-2 text-center">
        <div class="mb-2 mt-6 text-left">
          已有账号？
          <button type="button" class="duration-300 hover:text-emerald" @click="openLogin">
            登录
          </button>
        </div>
      </div>
    </div>
  </UModal>
</template>
