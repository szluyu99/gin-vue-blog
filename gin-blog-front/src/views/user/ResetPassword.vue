<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import { isCapsLockOn } from '@/utils/capsLock'
import { FIELD_LIMITS } from '@/utils/limits'

const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const userStore = useUserStore()

const code = computed(() => String(route.query.code ?? '').trim())
const form = ref({ password: '', confirm: '' })
const loading = ref(false)
// 两格密码共用一个「显示 / 隐藏」, 和登录 / 注册 / 个人中心一致
const showPassword = ref(false)
// 两格共用一个大写锁定提示
const capsLock = ref(false)

async function submit() {
  if (!form.value.password || form.value.password.length < 4) {
    window.$message?.warning('密码至少 4 位')
    return
  }
  if (form.value.password !== form.value.confirm) {
    window.$message?.warning('两次输入的密码不一致')
    return
  }
  if (loading.value) {
    return
  }

  loading.value = true
  try {
    await api.resetPassword({ code: code.value, password: form.value.password })
    window.$notify?.success('密码已重置，请用新密码登录')
    // 重置后旧 token 已失效, 打开登录框让用户直接登录
    appStore.setPrefillUsername(userStore.lastUsername || '')
    appStore.setLoginFlag(true)
    router.replace('/')
  }
  catch (err) {
    // 链接失效等错误由拦截器提示
    console.error(err)
  }
  finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="mx-auto mt-20 max-w-[480px] px-4">
    <div class="theme-card p-6">
      <h1 class="mb-2 text-xl font-bold">
        重置密码
      </h1>

      <template v-if="!code">
        <p class="my-6 text-muted">
          链接不完整，缺少重置凭证。请回到登录框重新申请找回密码。
        </p>
        <RouterLink to="/" class="text-primary hover:underline">
          返回首页
        </RouterLink>
      </template>

      <template v-else>
        <p class="mb-6 flex flex-wrap items-center justify-between gap-2 text-sm color-muted">
          <span>设置一个新密码，重置后之前登录的设备都会退出。</span>
          <button
            type="button"
            class="text-muted transition-colors hover:text-main"
            :aria-pressed="showPassword"
            @click="showPassword = !showPassword"
          >
            {{ showPassword ? '隐藏密码' : '显示密码' }}
          </button>
        </p>
        <form class="space-y-4" @submit.prevent="submit">
          <label class="flex items-center">
            <span class="mr-4 inline-block w-16 text-right"> 新密码 </span>
            <input
              v-model="form.password" :type="showPassword ? 'text' : 'password'" required :maxlength="FIELD_LIMITS.password" autocomplete="new-password" placeholder="至少 4 位"
              class="block w-full border-0 rounded-md p-2 text-main shadow-sm outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-emerald"
              @keydown="capsLock = isCapsLockOn($event)"
              @keyup="capsLock = isCapsLockOn($event)"
              @blur="capsLock = false"
            >
          </label>
          <label class="flex items-center">
            <span class="mr-4 inline-block w-16 text-right"> 确认 </span>
            <input
              v-model="form.confirm" :type="showPassword ? 'text' : 'password'" required :maxlength="FIELD_LIMITS.password" autocomplete="new-password" placeholder="再输一次"
              class="block w-full border-0 rounded-md p-2 text-main shadow-sm outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-emerald"
              @keydown="capsLock = isCapsLockOn($event)"
              @keyup="capsLock = isCapsLockOn($event)"
              @blur="capsLock = false"
            >
          </label>
          <p v-if="capsLock" class="text-xs text-amber-600 dark:text-amber-400" role="status">
            大写锁定已开启
          </p>
          <button
            type="submit" :disabled="loading"
            class="w-full rounded-lg bg-primary py-2 text-on-primary disabled:opacity-60 hover:brightness-95"
          >
            {{ loading ? '提交中…' : '确认重置' }}
          </button>
        </form>
      </template>
    </div>
  </div>
</template>
