<script setup>
import { computed, ref, watch } from 'vue'

import api from '@/api'
import UModal from '@/components/ui/UModal.vue'
import { useAppStore, useUserStore } from '@/store'
import { FIELD_LIMITS } from '@/utils/limits'

const appStore = useAppStore()
const userStore = useUserStore()

const forgotFlag = computed({
  get: () => appStore.forgotFlag,
  set: val => appStore.setForgotFlag(val),
})

const email = ref('')
const loading = ref(false)

// 每次打开都带上上次登录用的用户名, 大多数人填的就是注册邮箱
// immediate: 弹窗是 flag 先置 true 再挂载的, 第一次打开时 watch 还没建立,
// 不加 immediate 就填不上上次登录的用户名
watch(forgotFlag, (open) => {
  if (!open) {
    return
  }
  email.value = userStore.lastUsername || ''
  loading.value = false
}, { immediate: true })

async function submit() {
  const value = email.value.trim()
  if (!value) {
    window.$message?.warning('请输入注册时使用的邮箱')
    return
  }
  if (loading.value) {
    return
  }

  loading.value = true
  try {
    await api.forgotPassword({ email: value })
    // 不管邮箱是否存在, 后端都返回成功, 这里的文案也不用区分
    window.$notify?.success('如果该邮箱已注册，重置邮件已发送，请查收（15 分钟内有效）')
    forgotFlag.value = false
  }
  catch (err) {
    // 具体错误(如站点没配邮件服务)由请求拦截器统一提示, 这里保持弹窗打开方便重试
    console.error(err)
  }
  finally {
    loading.value = false
  }
}

function backToLogin() {
  forgotFlag.value = false
  appStore.setLoginFlag(true)
}
</script>

<template>
  <UModal v-model="forgotFlag" aria-label="找回密码" :width="480">
    <div class="mx-2 my-1">
      <div class="mb-2 text-xl font-bold">
        找回密码
      </div>
      <p class="text-sm color-muted">
        填写注册时使用的邮箱，我们会发一封带重置链接的邮件给你。
      </p>
      <form class="my-7 space-y-4" @submit.prevent="submit">
        <label class="flex items-center">
          <span class="mr-4 inline-block w-16 text-right"> 邮箱 </span>
          <input
            v-model="email" type="email" required :maxlength="FIELD_LIMITS.username" placeholder="注册邮箱" autocomplete="email"
            class="block w-full border-0 rounded-md p-2 text-main shadow-sm outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-emerald"
          >
        </label>
        <div class="my-2 text-center">
          <button
            type="submit" :disabled="loading"
            class="w-full rounded-lg bg-primary py-2 text-on-primary disabled:opacity-60 hover:brightness-95"
          >
            {{ loading ? '发送中…' : '发送重置邮件' }}
          </button>
          <div class="mt-4 flex justify-between">
            <button type="button" @click="backToLogin">
              返回登录
            </button>
            <button type="button" @click="forgotFlag = false">
              关闭
            </button>
          </div>
        </div>
      </form>
    </div>
  </UModal>
</template>
