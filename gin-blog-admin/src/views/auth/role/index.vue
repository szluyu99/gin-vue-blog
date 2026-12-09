<script setup>
import { NButton, NForm, NFormItem, NInput, NPopconfirm, NSwitch, NTag, NTree } from 'naive-ui'
import { h, onMounted, ref } from 'vue'

import api from '@/api'
import CommonPage from '@/components/common/CommonPage.vue'
import CrudModal from '@/components/crud/CrudModal.vue'
import CrudTable from '@/components/crud/CrudTable.vue'

import QueryItem from '@/components/crud/QueryItem.vue'
import { useCRUD } from '@/composables'
import { formatDate } from '@/utils'
import { latestOnly } from '@/utils/latest'

defineOptions({ name: '角色管理' })

const $table = ref(null)
const queryItems = ref({
  keyword: '',
})

const {
  modalVisible,
  modalAction,
  modalTitle,
  modalLoading,
  handleAdd,
  deleting,
  handleDelete,
  handleEdit,
  handleSave,
  modalForm,
  modalFormRef,
} = useCRUD({
  name: '角色',
  initForm: { name: '', label: '', menu_ids: [], resource_ids: [] },
  doCreate: api.saveOrUpdateRole,
  doDelete: api.deleteRole,
  doUpdate: api.saveOrUpdateRole,
  refresh: resetPage => $table.value?.refresh(resetPage),
})

// 菜单, 资源 跳出菜单的选项不同
const showMenu = ref(true)
const resourceOption = ref([]) // 资源选项
const menuOption = ref([]) // 菜单选项

// 后端 Name / Label 都是 required: 前端先拦一次, 不然会把
// "Field validation for 'Name' failed on the 'required' tag" 原文弹给用户
const rules = {
  name: { required: true, whitespace: true, message: '请输入角色名称', trigger: ['blur', 'input'] },
  label: { required: true, whitespace: true, message: '请输入角色标签', trigger: ['blur', 'input'] },
}

onMounted(() => {
  $table.value?.handleSearch()
})

// 拉取菜单/资源选项。每次都重新拉: 页面是 keep-alive 的, 在菜单管理里
// 新增/删除后切回来, 缓存过的选项树永远看不到新条目, 角色也就授不了新权限
async function loadOptions() {
  const [menu, resource] = await Promise.all([
    api.getMenuOption(),
    api.getResourceOption(),
  ])
  menuOption.value = menu.data ?? []
  resourceOption.value = resource.data ?? []
}

// 打开某个角色的权限弹窗
//
// 选项拉不回来时绝对不能照常打开: 保存走的是「整体替换角色关联」(见 handleUpdateDisable
// 上方的注释), 树是空的时候用户点确定就把这个角色的权限清空了
//
// 每次打开都要先等 loadOptions, 只认最后一次点击: 先点 A 再点 B 时,
// 如果 A 的选项后回来还照常 handleEdit(A), 弹窗会变成 A, 保存就会
// 整体替换 A 的权限, 而用户以为在改 B
const latestPermissionOpen = latestOnly()

async function openPermission(row, menuMode) {
  const isLatest = latestPermissionOpen()
  try {
    await loadOptions()
  }
  catch (err) {
    // 请求拦截器已经弹过失败原因 (两个选项接口同时挂时还会各弹一条),
    // 这里再弹一条只会让一次操作冒出两三个红条
    console.error(err)
    return
  }
  if (!isLatest()) {
    return
  }
  showMenu.value = menuMode
  handleEdit(row)
}

// 新建角色: 后端 SaveRole 已经支持一并写入 role_resource / role_menu,
// 所以这里把两棵树都给出来, 不用再走「先建角色, 再编辑权限」两趟
async function handleAddRole() {
  const isLatest = latestPermissionOpen()
  try {
    await loadOptions()
  }
  catch (err) {
    console.error(err)
    return
  }
  if (!isLatest()) {
    return
  }
  handleAdd()
}

// 禁用/启用角色: 以前开关写死 checkedValue: 1 / uncheckedValue: 0, 而后端 is_disable 是布尔值,
// 所以已禁用的角色也一直显示成关闭, 点了只弹「暂时还不支持」
// 注意必须带上 resource_ids / menu_ids: 后端 UpdateRole 会整体替换角色的资源与菜单关联,
// 不传就等于把这个角色的权限全清空
async function handleUpdateDisable(row) {
  if (!row.id) {
    return
  }
  row.publishing = true
  const isDisable = !row.is_disable
  try {
    await api.saveOrUpdateRole({
      id: row.id,
      name: row.name,
      label: row.label,
      is_disable: isDisable,
      resource_ids: row.resource_ids ?? [],
      menu_ids: row.menu_ids ?? [],
    })
    row.is_disable = isDisable
    $message?.success(isDisable ? '已禁用该角色' : '已启用该角色')
    // 留在当前页: 只改了一条记录的状态, 不该把用户送回第 1 页
    $table.value?.refresh(false)
  }
  catch (err) {
    console.error(err)
  }
  finally {
    row.publishing = false
  }
}

const columns = [
  {
    type: 'selection',
    width: 15,
    fixed: 'left',
  },
  {
    title: '角色名',
    key: 'name',
    width: 80,
    align: 'center',
    ellipsis: { tooltip: true },
  },
  {
    title: '角色标签',
    key: 'label',
    width: 80,
    align: 'center',
    render(row) {
      return h(NTag, { type: 'info' }, { default: () => row.label })
    },
  },
  {
    title: '创建日期',
    key: 'created_at',
    width: 60,
    align: 'center',
    render(row) {
      return h('span', formatDate(row.created_at))
    },
  },
  {
    title: '是否禁用',
    key: 'is_disable',
    width: 30,
    align: 'center',
    fixed: 'left',
    render(row) {
      return h(NSwitch, {
        'size': 'small',
        'rubberBand': false,
        'value': row.is_disable,
        'loading': !!row.publishing, // 修改 ing 动画
        'disabled': !!row.is_self_role,
        'title': row.is_self_role ? '不能禁用当前登录账号正在使用的角色' : undefined,
        'aria-label': `禁用角色 ${row.name}`,
        'onUpdateValue': () => handleUpdateDisable(row),
      })
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 100,
    align: 'center',
    fixed: 'right',
    render(row) {
      return [
        h(
          NButton,
          {
            size: 'tiny',
            quaternary: true,
            type: 'info',
            disabled: !!row.is_self_role,
            title: row.is_self_role ? '不能修改当前登录账号正在使用的角色权限' : undefined,
            onClick: () => openPermission(row, true),
          },
          {
            default: () => '菜单权限',
            icon: () => h('i', { class: 'i-material-symbols:edit-outline' }),
          },
        ),
        h(
          NButton,
          {
            size: 'tiny',
            quaternary: true,
            type: 'info',
            disabled: !!row.is_self_role,
            title: row.is_self_role ? '不能修改当前登录账号正在使用的角色权限' : undefined,
            onClick: () => openPermission(row, false),
          },
          {
            default: () => '资源权限',
            icon: () => h('i', { class: 'i-ic:baseline-folder-open' }),
          },
        ),
        h(
          NPopconfirm,
          {
            onPositiveClick: () => handleDelete([row.id], false),
            onNegativeClick: () => {},
          },
          {
            trigger: () =>
              h(
                NButton,
                {
                  size: 'small',
                  type: 'error',
                  style: 'margin-left: 15px;',
                  disabled: !!row.is_self_role,
                  title: row.is_self_role ? '不能删除当前登录账号正在使用的角色' : undefined,
                },
                {
                  default: () => '删除',
                  icon: () => h('i', { class: 'i-material-symbols:delete-outline' }),
                },
              ),
            default: () => h('div', {}, '确定删除该角色吗?'),
          },
        ),
      ]
    },
  },
]
</script>

<template>
  <CommonPage title="角色管理">
    <template #action>
      <NButton type="primary" @click="handleAddRole">
        <template #icon>
          <i class="i-material-symbols:add" />
        </template>
        新建角色
      </NButton>
      <NButton
        type="error"
        :disabled="!$table?.selections.length"
        :loading="deleting"
        @click="handleDelete($table?.selections)"
      >
        <template #icon>
          <i class="i-material-symbols:add" />
        </template>
        批量删除
      </NButton>
    </template>

    <CrudTable
      ref="$table"
      v-model:query-items="queryItems"
      :columns="columns"
      :get-data="api.getRoles"
    >
      <template #queryBar>
        <QueryItem label="角色名" :label-width="50">
          <NInput
            v-model:value="queryItems.keyword"
            clearable
            type="text"
            placeholder="请输入角色名"
            @keydown.enter="$table?.handleSearch($event)"
          />
        </QueryItem>
      </template>
    </CrudTable>

    <CrudModal
      v-model:visible="modalVisible"
      :title="modalTitle"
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
        :disabled="modalAction === 'view'"
      >
        <NFormItem label="角色名" path="name">
          <NInput v-model:value="modalForm.name" placeholder="请输入角色名称" />
        </NFormItem>
        <NFormItem label="角色标签" path="label">
          <NInput v-model:value="modalForm.label" placeholder="请输入角色标签" />
        </NFormItem>
        <!-- 新增时两棵树都给出; 编辑时按入口按钮只展示对应的那棵 -->
        <template v-if="modalAction === 'add'">
          <NFormItem label="菜单权限" path="menu_ids">
            <NTree
              :data="menuOption"
              :checked-keys="modalForm.menu_ids"
              checkable cascade expand-on-click block-line
              @update:checked-keys="(v) => (modalForm.menu_ids = v)"
            />
          </NFormItem>
          <NFormItem label="资源权限" path="resource_ids">
            <NTree
              :data="resourceOption"
              :checked-keys="modalForm.resource_ids"
              block-line checkable expand-on-click cascade accordion
              @update:checked-keys="(v) => (modalForm.resource_ids = v)"
            />
          </NFormItem>
        </template>
        <template v-else-if="modalAction === 'edit'">
          <NFormItem v-if="showMenu" label="菜单权限" path="menu_ids">
            <NTree
              :data="menuOption"
              :checked-keys="modalForm.menu_ids"

              checkable cascade expand-on-click block-line
              @update:checked-keys="(v) => (modalForm.menu_ids = v)"
            />
          </NFormItem>
          <NFormItem v-else label="资源权限" path="resource_ids">
            <NTree
              :data="resourceOption"
              :checked-keys="modalForm.resource_ids"

              block-line checkable expand-on-click cascade accordion
              @update:checked-keys="(v) => (modalForm.resource_ids = v)"
            />
          </NFormItem>
        </template>
      </NForm>
    </CrudModal>
  </CommonPage>
</template>
