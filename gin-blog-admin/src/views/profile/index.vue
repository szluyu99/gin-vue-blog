<script setup>
import { NAlert, NButton, NForm, NFormItem, NInput, NTabPane, NTabs } from 'naive-ui'
import { computed, onMounted, ref } from 'vue'

import api from '@/api'
import UploadOne from '@/components//UploadOne.vue'
import CommonPage from '@/components/common/CommonPage.vue'
import { useUnsavedGuard } from '@/composables/useUnsavedGuard'
import { useAuthStore, useUserStore } from '@/store'
import { FIELD_LIMITS } from '@/utils/limits'

// 组件名必须和菜单名一致, 后台菜单的「缓存」(KeepAlive) 才会生效
defineOptions({ name: '个人中心' })

const userStore = useUserStore()
const authStore = useAuthStore()

const infoFormRef = ref(null)
const infoForm = ref({
  // 用原始 avatar 而不是 userStore.avatar 这个 getter:
  // getter 跑过 convertImgUrl, 提交时会把展示用的地址(空头像时是占位图)写回库
  avatar: userStore.userInfo.avatar,
  nickname: userStore.nickname,
  intro: userStore.intro,
  website: userStore.website,
})

// 资料没拉下来时不能渲染一份空表单, 更不能把失败当成"没登录"
const profileError = ref(false)
// 首屏 / 重试拉取资料期间也不能渲染表单: userStore 里还是登录前 / 上一次的
// 快照, 此时保存会把空简介、旧头像写回去
const profileLoading = ref(true)

async function loadProfile() {
  profileError.value = false
  profileLoading.value = true
  try {
    await userStore.getUserInfo()
  }
  catch (err) {
    console.error(err)
    profileError.value = true
    return
  }
  finally {
    profileLoading.value = false
  }
  infoForm.value = {
    avatar: userStore.userInfo.avatar,
    nickname: userStore.nickname,
    intro: userStore.intro,
    website: userStore.website,
  }
  markSaved()
}

onMounted(loadProfile)

// 两个提交按钮都要带 loading 并在请求期间禁用:
// 改密码接口慢时连点两次, 第二次会带着已经失效的旧密码请求
const infoLoading = ref(false)
const passwordLoading = ref(false)

async function updateProfile() {
  infoFormRef.value?.validate(async (err) => {
    if (err) {
      return
    }
    // 表单校验是异步的: 连点两次时两个回调都能走到这里, 请求在途就忽略第二次,
    // 否则会先后提交两次、弹两次「更新成功」
    if (infoLoading.value) {
      return
    }
    // 以前是裸 await: 更新失败会留下未捕获的 rejection
    infoLoading.value = true
    try {
      // 请求在途时表单还能编辑, 基准取实际发出去的那一份
      const snapshot = infoSnapshot()
      await api.updateCurrent(infoForm.value)
      $message.success('更新成功!')
      // 更新成功就以发出去的表单为新基准, 后面刷新用户信息失败也不该一直提示「有未保存的修改」
      markSaved(snapshot)
      await userStore.getUserInfo()
    }
    catch (err) {
      console.error(err)
    }
    finally {
      infoLoading.value = false
    }
  })
}
const infoFormRules = {
  nickname: [
    {
      required: true,
      message: '请输入昵称',
      trigger: ['input', 'blur', 'change'],
    },
  ],
}

// 修改密码的表单
const passwordFormRef = ref(null)
const passwordForm = ref({
  old_password: '',
  new_password: '',
  confirm_password: '',
})

// 未保存提醒: 资料和改密都是手填的长表单, 切菜单 / 关页签前提醒一句。
// 改密只要填过任何一格就算有未保存的输入 (改成功后表单会清空, 自然回到干净状态)
const savedInfo = ref('')
function infoSnapshot() {
  const f = infoForm.value
  return JSON.stringify({
    avatar: f.avatar ?? '',
    nickname: f.nickname ?? '',
    intro: f.intro ?? '',
    website: f.website ?? '',
  })
}
const passwordDirty = computed(() => {
  const f = passwordForm.value
  return !!(f.old_password || f.new_password || f.confirm_password)
})
const isDirty = computed(() => (savedInfo.value !== '' && infoSnapshot() !== savedInfo.value) || passwordDirty.value)
const { confirmLeave } = useUnsavedGuard(isDirty)
defineExpose({ confirmLeave })

function markSaved(snapshot = infoSnapshot()) {
  savedInfo.value = snapshot
}

function updatePassword() {
  passwordFormRef.value?.validate(async (err) => {
    if (err) {
      return
    }
    // 同上: 校验是异步的, 连点两次时只认第一次
    if (passwordLoading.value) {
      return
    }
    passwordLoading.value = true
    try {
      await api.updateCurrentPassword(passwordForm.value)
      // 后端改密后会撤销所有已签发的 token: 不主动退出, 用户下一次点菜单才会
      // 被 1210 踢回登录页, 根本联想不到是改密导致的
      $message.success('密码已修改，请重新登录')
      // 改成功后清空, 否则旧密码留在框里, 再点一次会用已经失效的旧密码请求
      passwordForm.value = { old_password: '', new_password: '', confirm_password: '' }
      // 资料表单若有未保存的修改, 不先标记干净的话离开确认会卡住这次强制退出
      markSaved()
      authStore.forceOffline()
    }
    catch (err) {
      console.error(err)
    }
    finally {
      passwordLoading.value = false
    }
  })
}
const passwordFormRules = {
  old_password: [
    {
      required: true,
      message: '请输入旧密码',
      trigger: ['input', 'blur', 'change'],
    },
  ],
  new_password: [
    {
      required: true,
      message: '请输入新密码',
      trigger: ['input', 'blur', 'change'],
    },
  ],
  confirm_password: [
    {
      required: true,
      message: '请再次输入密码',
      trigger: ['input', 'blur'],
    },
    {
      validator: validatePasswordStartWith,
      message: '两次密码输入不一致',
      trigger: 'input',
    },
    {
      validator: validatePasswordSame,
      message: '两次密码输入不一致',
      trigger: ['blur', 'password-input'],
    },
  ],
}
function validatePasswordStartWith(rule, value) {
  return !!passwordForm.value.new_password && passwordForm.value.new_password.startsWith(value) && passwordForm.value.new_password.length >= value.length
}
function validatePasswordSame(rule, value) {
  return value === passwordForm.value.new_password
}
</script>

<template>
  <CommonPage :show-header="false">
    <NAlert v-if="profileError" type="error" class="mb-4" title="个人信息没加载出来">
      <div class="flex items-center justify-between gap-4">
        <span>请检查网络或服务状态后重试。</span>
        <NButton size="small" @click="loadProfile">
          重新加载
        </NButton>
      </div>
    </NAlert>
    <div v-else-if="profileLoading" class="text-muted py-16 text-center" role="status">
      个人信息加载中…
    </div>
    <NTabs v-else type="line" animated>
      <NTabPane name="website">
        <template #tab>
          修改信息
        </template>
        <div class="m-7 flex items-center">
          <div class="mr-7 w-50">
            <UploadOne
              v-model:preview="infoForm.avatar"
              :width="130"
              alt="头像"
            />
          </div>
          <NForm
            ref="infoFormRef"
            label-placement="left"
            label-align="left"
            label-width="100"
            :model="infoForm"
            :rules="infoFormRules"
            class="w-80"
          >
            <NFormItem label="昵称" path="nickname">
              <NInput
                v-model:value="infoForm.nickname"
                type="text"
                :maxlength="FIELD_LIMITS.nickname"
                placeholder="请填写昵称"
              />
            </NFormItem>
            <NFormItem label="个人简介" path="intro">
              <NInput
                v-model:value="infoForm.intro"
                type="text"
                :maxlength="FIELD_LIMITS.intro"
                placeholder="请填写个人简介"
              />
            </NFormItem>
            <NFormItem label="个人网站" path="website">
              <NInput
                v-model:value="infoForm.website"
                type="text"
                :maxlength="FIELD_LIMITS.website"
                placeholder="请填写个人网站"
              />
            </NFormItem>
            <NButton type="primary" :loading="infoLoading" :disabled="infoLoading" @click="updateProfile">
              修改
            </NButton>
          </NForm>
        </div>
      </NTabPane>
      <NTabPane name="contact">
        <template #tab>
          修改密码
        </template>
        <NForm
          ref="passwordFormRef"
          label-placement="left"
          label-align="left"
          :model="passwordForm"
          label-width="100"
          :rules="passwordFormRules"
          class="m-[30px] w-[400px]"
        >
          <NFormItem label="旧密码" path="old_password">
            <NInput
              v-model:value="passwordForm.old_password"
              type="password"
              :maxlength="FIELD_LIMITS.password"
              show-password-on="mousedown"
              placeholder="请输入旧密码"
            />
          </NFormItem>
          <NFormItem label="新密码" path="new_password">
            <NInput
              v-model:value="passwordForm.new_password"
              :disabled="!passwordForm.old_password"
              type="password"
              :maxlength="FIELD_LIMITS.password"
              show-password-on="mousedown"
              placeholder="请输入新密码"
            />
          </NFormItem>
          <NFormItem label="确认密码" path="confirm_password">
            <NInput
              v-model:value="passwordForm.confirm_password"
              :disabled="!passwordForm.new_password"
              type="password"
              :maxlength="FIELD_LIMITS.password"
              show-password-on="mousedown"
              placeholder="请再次输入新密码"
            />
          </NFormItem>
          <NButton type="primary" :loading="passwordLoading" :disabled="passwordLoading" @click="updatePassword">
            修改
          </NButton>
        </NForm>
      </NTabPane>
    </NTabs>
  </CommonPage>
</template>
