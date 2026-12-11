import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'

import api from '@/api'
import CrudTable from '@/components/crud/CrudTable.vue'
import { useAuthStore, useUserStore } from '@/store'
import UserListPage from './index.vue'

// 导出会动态 import exceljs: 换成轻量实现, 把表头和行记下来供断言
const exported = vi.hoisted(() => ({ rows: [] }))
vi.mock('exceljs', () => ({
  default: {
    Workbook: class {
      constructor() {
        this.xlsx = { writeBuffer: async () => new ArrayBuffer(8) }
      }

      addWorksheet() {
        return {
          addRows(rows) {
            exported.rows = rows
          },
        }
      }
    },
  },
}))

vi.mock('@/api', () => ({
  default: {
    getUsers: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    getRoleOption: vi.fn().mockResolvedValue({ code: 0, data: [] }),
    updateUser: vi.fn().mockResolvedValue({ code: 0 }),
    updateUserDisable: vi.fn().mockResolvedValue({ code: 0 }),
    updateUserPassword: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountPage() {
  return mount(UserListPage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

const user = {
  id: 3,
  username: 'guest',
  is_disable: false,
  info: { nickname: '游客', avatar: 'public/uploaded/a.png' },
  roles: [{ id: 2, name: 'guest' }],
}

describe('用户列表', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getUsers.mockReset().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    api.getRoleOption.mockReset().mockResolvedValue({ code: 0, data: [] })
    api.updateUserDisable.mockReset().mockResolvedValue({ code: 0 })
    api.updateUserPassword.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
    exported.rows = []
  })

  // 邮箱是登录账号, 后台按邮箱找人
  it('邮箱筛选传给用户列表接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getUsers).toHaveBeenCalled())
    expect(wrapper.vm.queryItems.email).toBe('')

    wrapper.vm.queryItems.email = 'guest@example.com'
    wrapper.findComponent(CrudTable).vm.handleSearch()

    await vi.waitFor(() => expect(api.getUsers).toHaveBeenLastCalledWith(expect.objectContaining({
      email: 'guest@example.com',
    })))
  })

  it('挂载时拉取角色选项', async () => {
    mountPage()
    await vi.waitFor(() => expect(api.getRoleOption).toHaveBeenCalled())
  })

  // 页面在 KeepAlive 里: 从角色管理新建角色再切回来时,
  // 角色选项和列表都要重新拉, 否则编辑弹窗里勾不到新角色
  it('keep-alive 再次激活时重新拉取列表和角色选项', async () => {
    // 用桩替掉 CrudTable: naive-ui 的表格在 jsdom 的 KeepAlive 激活时会调
    // container.scrollTo, 抛错会打断后续 hook; 这里只关心有没有触发查询
    let table
    const CrudTableStub = defineComponent({
      name: 'CrudTable',
      setup(_, { expose }) {
        table = { handleSearch: vi.fn(), refresh: vi.fn() }
        expose(table)
        return () => h('div')
      },
    })
    const Host = {
      components: { UserListPage },
      template: '<KeepAlive><UserListPage v-if="show" /></KeepAlive>',
      data: () => ({ show: true }),
    }
    const wrapper = mount(Host, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })
    await vi.waitFor(() => expect(api.getRoleOption).toHaveBeenCalledTimes(1))
    expect(table.handleSearch).toHaveBeenCalledTimes(1)

    wrapper.vm.show = false
    await flushPromises()
    wrapper.vm.show = true
    await vi.waitFor(() => expect(api.getRoleOption).toHaveBeenCalledTimes(2))
    // 切回来留在当前页, 不是回第 1 页
    expect(table.refresh).toHaveBeenCalledWith(false)
    expect(table.handleSearch).toHaveBeenCalledTimes(1)
  })

  it('拉取角色选项失败不抛出', async () => {
    api.getRoleOption.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getRoleOption).toHaveBeenCalled())
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.roleOptions).toEqual([])
  })

  it('编辑把 roles 映射成 role_ids, 昵称从 info 取', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')
    const row = { ...user }

    actions.render(row)[0].props.onClick()
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.modalForm.role_ids).toEqual([2])
    expect(wrapper.vm.modalForm.nickname).toBe('游客')
  })

  // 后端 Nickname 是 required: 清空昵称保存不该把校验原文弹给用户
  it('昵称为空时不发保存请求', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')
    actions.render({ ...user })[0].props.onClick()
    await flushPromises()

    wrapper.vm.modalForm.nickname = '  '
    await wrapper.vm.handleSave()
    expect(api.updateUser).not.toHaveBeenCalled()
  })

  // 编辑自己时不能改角色: 去掉最后一个管理角色会把自己锁在后台外面 (超管不受限)
  it('编辑自己时角色勾选被锁住, 编辑别人或超管自己不受影响', async () => {
    const store = useUserStore()
    store.userInfo = { ...store.userInfo, id: 11 }
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')
    const edit = row => actions.render(row)[0].props.onClick()

    edit({ ...user, user_info_id: 11, is_super: false })
    expect(wrapper.vm.roleEditLocked).toBe(true)

    edit({ ...user, user_info_id: 12, is_super: false })
    expect(wrapper.vm.roleEditLocked).toBe(false)

    edit({ ...user, user_info_id: 11, is_super: true })
    expect(wrapper.vm.roleEditLocked).toBe(false)
  })

  // 没有任何角色的用户 roles 可能是 null, 以前直接 .map 会抛在 onClick 里
  it('没有角色的用户点编辑不会抛异常', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')
    const row = { ...user, roles: null }

    expect(() => actions.render(row)[0].props.onClick()).not.toThrow()
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.modalForm.role_ids).toEqual([])
  })

  it('禁用开关成功后刷新列表, 失败回滚', async () => {
    const wrapper = mountPage()
    const row = { ...user }

    await wrapper.vm.handleUpdateDisable(row)
    expect(api.updateUserDisable).toHaveBeenCalledWith(3, true)
    expect(row.is_disable).toBe(true)
    expect(row.publishing).toBe(false)

    api.updateUserDisable.mockRejectedValue(new Error('boom'))
    await wrapper.vm.handleUpdateDisable(row)
    expect(row.is_disable).toBe(true)
  })

  // 只改一条记录的状态, 不该把用户送回第 1 页
  it('禁用开关成功后留在当前页', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ refresh, handleSearch: vi.fn(), selections: [], tableData: [] })
        return () => h('div')
      },
    })
    const wrapper = mount(UserListPage, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    await wrapper.vm.handleUpdateDisable({ ...user })

    expect(refresh).toHaveBeenCalledWith(false)
  })

  // 停用自己会立刻把自己踢出后台, 开关先禁用掉, 不等后端报错
  it('当前登录账号那一行的禁用开关不可点', async () => {
    const store = useUserStore()
    store.userInfo = { ...store.userInfo, id: 11 }
    const wrapper = mountPage()
    const disableCol = wrapper.vm.columns.find(e => e.key === 'is_disable')

    const self = disableCol.render({ ...user, id: 8, user_info_id: 11 })
    expect(self.props.disabled).toBe(true)
    expect(self.props.title).toBe('不能禁用当前登录的账号')

    const other = disableCol.render({ ...user, id: 9, user_info_id: 12 })
    expect(other.props.disabled).toBe(false)
  })

  it('重置密码: 打开弹窗带上用户名, 保存调用接口并关闭', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')

    actions.render({ ...user })[1].props.onClick()
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.passwordModalVisible).toBe(true)
    expect(wrapper.vm.passwordForm).toMatchObject({ id: 3, username: 'guest' })

    wrapper.vm.passwordForm.password = '654321'
    await wrapper.vm.$nextTick()
    await wrapper.vm.handleSavePassword()

    expect(api.updateUserPassword).toHaveBeenCalledWith(3, '654321')
    expect(wrapper.vm.passwordModalVisible).toBe(false)
    expect(window.$message.success).toHaveBeenCalled()
  })

  // 重置自己的密码会让当前 token 立刻失效: 主动退出, 别等下一次请求才被踢
  it('重置自己的密码后强制下线', async () => {
    const store = useUserStore()
    store.userInfo = { ...store.userInfo, id: 11 }
    const authStore = useAuthStore()
    const offline = vi.spyOn(authStore, 'forceOffline').mockImplementation(() => {})
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')

    actions.render({ ...user, id: 8, user_info_id: 11 })[1].props.onClick()
    await wrapper.vm.$nextTick()
    wrapper.vm.passwordForm.password = '654321'
    await wrapper.vm.$nextTick()
    await wrapper.vm.handleSavePassword()

    expect(offline).toHaveBeenCalled()
    expect(window.$message.warning).toHaveBeenCalledWith('当前账号密码已重置，请用新密码重新登录')
    expect(window.$message.success).not.toHaveBeenCalledWith('密码已重置，该用户需要重新登录')
    offline.mockRestore()
  })

  // 校验是异步的: 连点「确定」以前会发两次重置密码
  it('重置密码连点只发一次请求', async () => {
    const wrapper = mountPage()
    wrapper.vm.passwordForm = { id: 3, username: 'u', password: '654321' }
    const resolvers = []
    wrapper.vm.passwordFormRef = { validate: () => new Promise(r => resolvers.push(r)) }

    const first = wrapper.vm.handleSavePassword()
    const second = wrapper.vm.handleSavePassword()
    expect(wrapper.vm.passwordSaving).toBe(true)
    expect(resolvers).toHaveLength(1)
    resolvers.forEach(r => r())
    await Promise.all([first, second])
    await vi.waitFor(() => expect(api.updateUserPassword).toHaveBeenCalled())

    expect(api.updateUserPassword).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.passwordSaving).toBe(false)
  })

  it('新密码不合法时不发请求', async () => {
    const wrapper = mountPage()
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')
    actions.render({ ...user })[1].props.onClick()
    await wrapper.vm.$nextTick()

    wrapper.vm.passwordForm.password = '1'
    await wrapper.vm.$nextTick()
    await wrapper.vm.handleSavePassword()

    expect(api.updateUserPassword).not.toHaveBeenCalled()
    expect(wrapper.vm.passwordModalVisible).toBe(true)
  })

  // 角色选项加载失败: 编辑弹窗不能只剩空列表, 要能重试
  it('角色选项加载失败时可重试', async () => {
    api.getRoleOption.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.roleError).toBe(true))

    api.getRoleOption.mockResolvedValueOnce({ code: 0, data: [{ value: 2, label: 'guest' }] })
    await wrapper.vm.loadRoleOptions()

    expect(wrapper.vm.roleError).toBe(false)
    expect(wrapper.vm.roleOptions).toEqual([{ value: 2, label: 'guest' }])
  })
})

describe('用户列表导出', () => {
  const pageRows = (start, count) => Array.from({ length: count }, (_, i) => ({ id: start + i }))

  // 表格每页 10 条, 导出必须把筛选结果全取回来
  it('按 100 条一页取完全部筛选结果', async () => {
    api.getUsers.mockImplementation(async ({ page_num }) => ({
      code: 0,
      data: {
        page_data: page_num === 1 ? pageRows(1, 100) : pageRows(101, 5),
        total: 105,
      },
    }))
    const wrapper = mountPage()

    const rows = await wrapper.vm.fetchAllForExport()

    expect(rows).toHaveLength(105)
    expect(rows[104].id).toBe(105)
    expect(api.getUsers).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2, page_size: 100 }))
  })

  // 导出的列要是可读文本: 昵称和角色在关联对象里, 状态不能是 true/false
  it('台账列是还原后的可读文本, 不含头像和操作列', async () => {
    api.getUsers.mockResolvedValue({
      code: 0,
      data: {
        page_data: [{
          ...user,
          login_type: 1,
          created_at: '2026-09-01T10:00:00Z',
          last_login_time: null,
        }],
        total: 1,
      },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getUsers).toHaveBeenCalled())

    await wrapper.findAll('button').find(b => b.text() === '导出').trigger('click')
    await vi.waitFor(() => expect(exported.rows.length).toBeGreaterThan(0))

    const [header, row] = exported.rows
    expect(header).not.toContain('头像')
    expect(header).not.toContain('操作')
    expect(row[header.indexOf('昵称')]).toBe('游客')
    expect(row[header.indexOf('登录方式')]).toBe('邮箱')
    expect(row[header.indexOf('用户角色')]).toBe('guest')
    expect(row[header.indexOf('禁用')]).toBe('正常')
    expect(row[header.indexOf('上次登录时间')]).toBe('—')
  })
})
