<script setup>
import { NButton, NCheckbox, NCheckboxGroup, NForm, NFormItem, NImage, NInput, NSelect, NSpace, NSwitch, NTag } from 'naive-ui'
import { h, onActivated, onMounted, ref } from 'vue'

import api from '@/api'
import { loginTypeMap, loginTypeOptions } from '@/assets/config'
import CommonPage from '@/components/common/CommonPage.vue'
import CrudModal from '@/components/crud/CrudModal.vue'

import CrudTable from '@/components/crud/CrudTable.vue'
import QueryItem from '@/components/crud/QueryItem.vue'
import { useCRUD } from '@/composables'
import { useAuthStore, useUserStore } from '@/store'
import { avatarUrl, formatDate, IMG_PLACEHOLDER } from '@/utils'
import { FIELD_LIMITS } from '@/utils/limits'

defineOptions({ name: '用户列表' })

const userStore = useUserStore()
const authStore = useAuthStore()

// 当前登录的账号不能停用自己: 禁用后自己立刻被踢出后台, 只有一个超管时站点就锁死了
// (后端也会拦, 这里先让开关不可点, 不用等报错)
function isSelf(row) {
  return !!userStore.userId && row.user_info_id === userStore.userId
}

// 编辑自己时角色勾选要锁住: 去掉最后一个管理角色同样会把自己锁在后台外面。
// 超管不靠角色鉴权, 不用锁
const roleEditLocked = ref(false)

const $table = ref(null)
const queryItems = ref({
  username: '',
  nickname: '',
  email: '',
  login_type: null,
})

const {
  modalVisible,
  modalLoading,
  handleSave,
  handleEdit,
  modalForm,
  modalFormRef,
} = useCRUD({
  name: '用户',
  doUpdate: api.updateUser,
  refresh: resetPage => $table.value?.refresh(resetPage),
})

const roleOptions = ref([])
// 角色选项加载失败: 编辑弹窗里只剩空列表, 要给重试而不是静默
const roleError = ref(false)

// 后端 UpdateUserReq.Nickname 是 required: 前端先拦一次,
// 不然清空昵称保存会看到 "Field validation for 'Nickname' failed" 原文
const rules = {
  nickname: { required: true, whitespace: true, message: '请输入用户昵称', trigger: ['blur', 'input'] },
}

// 重置密码的独立弹窗, 和编辑用户资料不是一套表单
const passwordModalVisible = ref(false)
const passwordSaving = ref(false)
const passwordFormRef = ref(null)
const passwordForm = ref({ id: 0, username: '', password: '' })

async function loadRoleOptions() {
  try {
    const resp = await api.getRoleOption()
    roleOptions.value = resp.data
    roleError.value = false
  }
  catch (err) {
    console.error(err)
    roleError.value = true
  }
}

onMounted(() => {
  // 拦截器已经弹过错误提示, 这里补 catch 只是别留下 unhandled rejection
  loadRoleOptions()
  $table.value?.handleSearch()
})

// 页面在 KeepAlive 里: 切走再切回不会重新挂载, 不刷新的话列表和角色选项
// 一直停在第一次进入时的数据, 新建的角色在编辑弹窗里也勾不到。
// 首次激活紧跟在 onMounted 后面, 跳过, 避免重复请求
let activatedOnce = false
onActivated(() => {
  if (!activatedOnce) {
    activatedOnce = true
    return
  }
  loadRoleOptions()
  // 留在当前页: 切走再切回同一个筛选条件, 不该把人送回第 1 页
  $table.value?.refresh(false)
})

// 导出全部筛选结果: 表格每页 10 条, 只导当前页会漏掉后面的账号。
// 后端 page_size 上限 100, 按 100 一页循环取到 total 为止
async function fetchAllForExport() {
  const rows = []
  for (let page = 1; ; page++) {
    const resp = await api.getUsers({
      ...queryItems.value,
      page_num: page,
      page_size: 100,
    })
    const data = resp.data?.page_data ?? []
    rows.push(...data)
    if (!data.length || rows.length >= (resp.data?.total ?? 0)) {
      return rows
    }
  }
}

const columns = [
  {
    title: '头像',
    key: 'avatar',
    width: 30,
    align: 'center',
    // 图片地址对导出的账号台账没意义
    hideInExcel: true,
    render(row) {
      return h(NImage, {
        'alt': `${row.nickname ?? '用户'}的头像`,
        'height': 30,
        'imgProps': { style: { 'border-radius': '3px' } },
        'src': avatarUrl(row.info?.avatar),
        'fallback-src': IMG_PLACEHOLDER, // 加载失败时用内联占位图, 不再请求外网
        'show-toolbar-tooltip': true,
      })
    },
  },
  {
    title: '昵称',
    key: 'nickname',
    width: 60,
    align: 'center',
    ellipsis: { tooltip: true },
    exportValue: row => row.info?.nickname || '',
    render(row) {
      return h('span', row.info?.nickname)
    },
  },
  {
    title: '登录方式',
    key: 'login_type',
    width: 40,
    align: 'center',
    exportValue: row => loginTypeMap[row.login_type]?.name ?? '—',
    render(row) {
      // 0 是没登记登录方式的账号 (管理员 / 演示账号), 不是数据异常
      const type = loginTypeMap[row.login_type]
      if (!type) {
        return h('span', '—')
      }
      return h(
        NTag,
        { type: type.tag },
        { default: () => type.name },
      )
    },
  },
  {
    title: '用户角色',
    key: 'role',
    width: 80,
    align: 'center',
    exportValue: row => (row.is_super ? '超级管理员' : (row.roles ?? []).map(r => r.name).join(' / ') || '无'),
    render(row) {
      if (row.is_super) {
        return h(NTag, { type: 'error' }, { default: () => '超级管理员' })
      }
      const roles = row.roles ?? []
      const groups = []
      for (let i = 0; i < roles.length; i++) {
        groups.push(h(NTag, { type: 'info', style: { margin: '2px 3px' } }, { default: () => roles[i].name }))
      }
      return h('span', groups.length ? groups : '无')
    },
  },
  {
    title: '登录 IP',
    key: 'ip_address',
    width: 70,
    align: 'center',
    ellipsis: { tooltip: true },
    render(row) {
      return h('span', row.ip_address || '未知')
    },
  },
  {
    title: '登录地址',
    key: 'ip_source',
    width: 70,
    align: 'center',
    ellipsis: { tooltip: true },
    render(row) {
      return h('span', row.ip_source || '未知')
    },
  },
  {
    title: '创建时间',
    key: 'created_at',
    align: 'center',
    width: 70,
    exportValue: row => formatDate(row.created_at),
    render(row) {
      return h(
        NButton,
        { size: 'small', type: 'text', ghost: true },
        {
          default: () => formatDate(row.created_at),
          icon: () => h('i', { class: 'i-mdi:update' }),
        },
      )
    },
  },
  {
    title: '上次登录时间',
    key: 'last_login_time',
    align: 'center',
    width: 70,
    exportValue: row => (row.last_login_time ? formatDate(row.last_login_time) : '—'),
    render(row) {
      return h(
        NButton,
        { size: 'small', type: 'text', ghost: true },
        {
          default: () => row.last_login_time ? formatDate(row.last_login_time) : '—',
          icon: () => h('i', { class: 'i-mdi:update' }),
        },
      )
    },
  },
  {
    title: '禁用',
    key: 'is_disable',
    width: 30,
    align: 'center',
    fixed: 'left',
    exportValue: row => (row.is_disable ? '已禁用' : '正常'),
    render(row) {
      return h(NSwitch, {
        'size': 'small',
        'rubberBand': false,
        'value': row.is_disable,
        'loading': !!row.publishing,
        'disabled': isSelf(row),
        'title': isSelf(row) ? '不能禁用当前登录的账号' : undefined,
        // 表格里一排开关, 读屏要知道这一行是谁
        'aria-label': `禁用用户 ${row.username ?? row.nickname ?? ''}`,
        'onUpdateValue': () => handleUpdateDisable(row),
      })
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 110,
    align: 'center',
    fixed: 'right',
    hideInExcel: true,
    render(row) {
      return [
        h(
          NButton,
          {
            size: 'small',
            type: 'primary',
            onClick: () => {
              row.nickname = row.info?.nickname
              // roles => role_ids, 没有任何角色的用户 roles 可能是 null
              row.role_ids = row.roles?.map(e => e.id) ?? []
              roleEditLocked.value = isSelf(row) && !row.is_super
              handleEdit(row)
            },
          },
          {
            default: () => '编辑',
            icon: () => h('i', { class: 'i-material-symbols:edit-outline' }),
          },
        ),
        h(
          NButton,
          {
            size: 'small',
            type: 'warning',
            style: 'margin-left: 10px;',
            onClick: () => handleResetPassword(row),
          },
          { default: () => '重置密码' },
        ),
      ]
    },
  },
]

// 修改用户禁用状态
async function handleUpdateDisable(row) {
  if (!row.id) {
    return
  }
  row.publishing = true
  row.is_disable = !row.is_disable
  try {
    await api.updateUserDisable(row.id, row.is_disable)
    $message?.success(row.is_disable ? '已禁用该用户' : '已取消禁用该用户')
    // 留在当前页: 只改了一条记录的状态, 不该把用户送回第 1 页
    $table.value?.refresh(false)
  }
  catch (err) {
    row.is_disable = !row.is_disable
    console.error(err)
  }
  finally {
    row.publishing = false
  }
}

// 管理员重置用户密码
function handleResetPassword(row) {
  passwordForm.value = { id: row.id, username: row.username, user_info_id: row.user_info_id, password: '' }
  passwordModalVisible.value = true
}

async function handleSavePassword() {
  // 校验是异步的: 连点「确定」时两个调用都能通过前面的判断, 会发两次重置密码。
  // 在 await 之前同步占位, 第二次直接忽略
  if (passwordSaving.value) {
    return
  }
  passwordSaving.value = true
  try {
    const valid = await passwordFormRef.value?.validate().then(() => true).catch(() => false)
    if (!valid) {
      return
    }
    await api.updateUserPassword(passwordForm.value.id, passwordForm.value.password)
    passwordModalVisible.value = false
    // 重置自己的密码会让后端立刻吊销当前 token, 和「个人中心改密」一样主动退出,
    // 别等下一次请求才被 1210 强制下线, 那样正在编辑的内容会丢
    if (isSelf(passwordForm.value)) {
      $message?.warning('当前账号密码已重置，请用新密码重新登录')
      authStore.forceOffline()
      return
    }
    $message?.success('密码已重置，该用户需要重新登录')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    passwordSaving.value = false
  }
}
</script>

<template>
  <CommonPage title="用户列表">
    <template #action>
      <NButton type="primary" secondary :loading="$table?.exporting" @click="$table?.handleExport()">
        <template #icon>
          <i class="i-mdi:download" />
        </template>
        导出
      </NButton>
    </template>
    <CrudTable
      ref="$table"
      v-model:query-items="queryItems"
      :columns="columns"
      :export-all="fetchAllForExport"
      export-name="用户"
      :get-data="api.getUsers"
    >
      <template #queryBar>
        <QueryItem label="昵称" :label-width="40" :content-width="160">
          <NInput
            v-model:value="queryItems.nickname"
            clearable
            type="text"
            placeholder="请输入昵称"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
        <QueryItem label="用户名" :label-width="60" :content-width="160">
          <NInput
            v-model:value="queryItems.username"
            clearable
            type="text"
            placeholder="请输入用户名"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
        <QueryItem label="邮箱" :label-width="40" :content-width="180">
          <NInput
            v-model:value="queryItems.email"
            clearable
            type="text"
            placeholder="请输入邮箱"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
        <QueryItem label="登录方式" :label-width="70" :content-width="160">
          <NSelect
            v-model:value="queryItems.login_type"
            clearable
            filterable
            placeholder="请选择登录方式"
            :options="loginTypeOptions"
            @update:value="$table?.handleSearch()"
          />
        </QueryItem>
      </template>
    </CrudTable>

    <CrudModal
      v-model:visible="modalVisible"
      title="修改用户"
      :loading="modalLoading"
      @save="handleSave"
    >
      <NForm
        ref="modalFormRef"
        label-placement="left"
        label-align="left"
        :label-width="80"
        :model="modalForm"
        :rules="rules"
      >
        <NFormItem label="用户昵称" path="nickname">
          <NInput
            v-model:value="modalForm.nickname"
            :maxlength="FIELD_LIMITS.nickname"
            clearable
            placeholder="请输入用户昵称"
          />
        </NFormItem>
        <NFormItem label="角色" path="role_ids">
          <NCheckboxGroup v-model:value="modalForm.role_ids" :disabled="roleEditLocked">
            <NSpace item-style="display: flex;">
              <NCheckbox
                v-for="item in roleOptions"
                :key="item.value"
                :value="item.value"
                :label="item.label"
              />
            </NSpace>
          </NCheckboxGroup>
          <p v-if="roleError" class="mt-1 text-xs color-gray-500">
            角色选项加载失败
            <NButton text size="tiny" type="primary" @click="loadRoleOptions">
              重试
            </NButton>
          </p>
          <p v-if="roleEditLocked" class="mt-1 text-xs color-gray-500">
            不能修改自己的角色，请让其他管理员操作
          </p>
        </NFormItem>
      </NForm>
    </CrudModal>

    <CrudModal
      v-model:visible="passwordModalVisible"
      title="重置密码"
      :loading="passwordSaving"
      ok-text="重置"
      @save="handleSavePassword"
    >
      <NForm
        ref="passwordFormRef"
        label-placement="left"
        label-align="left"
        :label-width="80"
        :model="passwordForm"
      >
        <NFormItem label="用户">
          <span>{{ passwordForm.username }}</span>
        </NFormItem>
        <NFormItem
          label="新密码"
          path="password"
          :rule="{
            required: true,
            min: 4,
            max: 20,
            message: '密码长度为 4-20 位',
            trigger: ['input', 'blur'],
          }"
        >
          <NInput
            v-model:value="passwordForm.password"
            type="password"
            :maxlength="FIELD_LIMITS.password"
            show-password-on="click"
            clearable
            placeholder="请输入新密码"
          />
        </NFormItem>
        <p class="text-xs color-gray-500">
          重置后该用户已签发的登录状态会立即失效，需要用新密码重新登录。
        </p>
      </NForm>
    </CrudModal>
  </CommonPage>
</template>
