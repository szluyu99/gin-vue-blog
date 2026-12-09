import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'

import api from '@/api'
import RolePage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getRoles: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    getMenuOption: vi.fn(),
    getResourceOption: vi.fn(),
    saveOrUpdateRole: vi.fn().mockResolvedValue({ code: 0 }),
    deleteRole: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

const menus = [{ key: 1, label: '系统管理', children: [{ key: 2, label: '菜单管理' }] }]
const resources = [{ key: 10, label: '文章模块', children: [{ key: 11, label: '新增文章' }] }]

function mountPage() {
  return mount(RolePage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

describe('角色管理', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getMenuOption.mockReset().mockResolvedValue({ code: 0, data: menus })
    api.getResourceOption.mockReset().mockResolvedValue({ code: 0, data: resources })
    api.saveOrUpdateRole.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
  })

  // 后端 Name / Label 是 required, 前端没有规则时会把校验原文弹给用户
  it('角色名或标签为空时不发保存请求', async () => {
    const wrapper = mountPage()
    await wrapper.vm.handleAddRole()
    await flushPromises()

    wrapper.vm.modalForm.name = ''
    wrapper.vm.modalForm.label = 'editor'
    await wrapper.vm.handleSave()
    expect(api.saveOrUpdateRole).not.toHaveBeenCalled()

    wrapper.vm.modalForm.name = '编辑'
    wrapper.vm.modalForm.label = '  '
    await wrapper.vm.handleSave()
    expect(api.saveOrUpdateRole).not.toHaveBeenCalled()
  })

  it('新建角色会预取菜单与资源选项', async () => {
    // 回归 A11: 原来两棵树只在 modalAction === 'edit' 时渲染, option 预取还被注释着,
    // 用户必须先建角色再编辑一次权限
    const wrapper = mountPage()
    await wrapper.vm.handleAddRole()

    expect(api.getMenuOption).toHaveBeenCalled()
    expect(api.getResourceOption).toHaveBeenCalled()
    expect(wrapper.vm.modalAction).toBe('add')
    expect(wrapper.vm.menuOption).toEqual(menus)
    expect(wrapper.vm.resourceOption).toEqual(resources)
  })

  // 选项加载失败: 提示由请求拦截器统一弹 (两个接口同时挂会各弹一条),
  // 视图不再叠加; 弹窗也不能打开, 否则空权限树保存会清空角色授权
  it('权限选项加载失败时不开弹窗也不重复提示', async () => {
    api.getMenuOption.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await wrapper.vm.openPermission({ id: 1, name: 'A', label: 'a' }, true)

    expect(wrapper.vm.modalVisible).toBe(false)
    expect(window.$message.error).not.toHaveBeenCalled()
  })

  it('新建表单里 menu_ids / resource_ids 是数组', async () => {
    const wrapper = mountPage()
    await wrapper.vm.handleAddRole()

    expect(wrapper.vm.modalForm.menu_ids).toEqual([])
    expect(wrapper.vm.modalForm.resource_ids).toEqual([])
  })

  it('新建时勾选的权限会一起提交', async () => {
    const wrapper = mountPage()
    await wrapper.vm.handleAddRole()

    wrapper.vm.modalForm.name = '编辑'
    wrapper.vm.modalForm.label = 'editor'
    wrapper.vm.modalForm.menu_ids = [1, 2]
    wrapper.vm.modalForm.resource_ids = [11]

    await wrapper.vm.handleSave()

    expect(api.saveOrUpdateRole).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '编辑',
        label: 'editor',
        menu_ids: [1, 2],
        resource_ids: [11],
      }),
    )
  })

  // 菜单树以前没有 cascade: 只勾子菜单时父菜单不会被勾上, 后端又只认勾选值,
  // 侧边栏只从一级菜单建树, 这个角色登录后导航里什么都看不到
  it('菜单权限树按级联勾选', async () => {
    const wrapper = mountPage()
    await wrapper.vm.handleAddRole()
    await wrapper.vm.$nextTick()

    const trees = wrapper.findAllComponents({ name: 'Tree' })
    expect(trees.length).toBeGreaterThanOrEqual(2)
    expect(trees[0].props('cascade')).toBe(true)
  })

  // 页面是 keep-alive 的: 新增菜单/接口后切回来, 缓存选项会看不到新条目
  it('每次打开权限弹窗都重新拉取选项', async () => {
    const wrapper = mountPage()
    await wrapper.vm.handleAddRole()
    await wrapper.vm.handleAddRole()

    expect(api.getMenuOption).toHaveBeenCalledTimes(2)
    expect(api.getResourceOption).toHaveBeenCalledTimes(2)
  })

  it('重新拉取后能看到新增的菜单', async () => {
    api.getMenuOption
      .mockResolvedValueOnce({ code: 0, data: [{ id: 1, label: '旧菜单' }] })
      .mockResolvedValueOnce({ code: 0, data: [{ id: 1, label: '旧菜单' }, { id: 2, label: '新菜单' }] })
    const wrapper = mountPage()

    await wrapper.vm.handleAddRole()
    expect(wrapper.vm.menuOption).toHaveLength(1)

    await wrapper.vm.handleAddRole()
    expect(wrapper.vm.menuOption.map(e => e.label)).toContain('新菜单')
  })

  // 选项是异步拉的: 先点 A 再点 B 时, A 后回来不能把弹窗改回 A,
  // 否则保存会整体替换 A 的权限, 而用户以为在改 B
  it('快速点两个角色时只打开最后点的那个', async () => {
    const resolvers = []
    api.getMenuOption.mockImplementation(() => new Promise((resolve) => {
      resolvers.push(resolve)
    }))
    const wrapper = mountPage()

    const first = wrapper.vm.openPermission({ id: 1, name: 'A', label: 'a' }, true)
    const second = wrapper.vm.openPermission({ id: 2, name: 'B', label: 'b' }, false)

    // 后点的 B 先返回, 先点的 A 更晚返回
    resolvers[1]({ code: 0, data: menus })
    await second
    resolvers[0]({ code: 0, data: menus })
    await first

    expect(wrapper.vm.modalAction).toBe('edit')
    expect(wrapper.vm.modalForm.id).toBe(2)
    expect(wrapper.vm.showMenu).toBe(false)
  })

  // 回归 A15: 开关原来写死 checkedValue: 1 / uncheckedValue: 0, 而后端 is_disable 是布尔值,
  // 已禁用的角色也一直显示成关闭
  it('禁用开关按布尔值渲染', () => {
    const wrapper = mountPage()
    const column = wrapper.vm.columns.find(e => e.key === 'is_disable')
    const vnode = column.render({ id: 1, is_disable: true })

    expect(vnode.props.value).toBe(true)
    expect(vnode.props.checkedValue).toBeUndefined()
    expect(vnode.props.uncheckedValue).toBeUndefined()
  })

  // 自己正在用的角色不能禁用 / 删除, 否则后台权限会一起消失
  it('当前登录账号在用的角色, 开关和删除按钮都禁用', () => {
    const wrapper = mountPage()
    const switchCol = wrapper.vm.columns.find(e => e.key === 'is_disable')
    const actions = wrapper.vm.columns.find(e => e.key === 'actions')

    const mine = switchCol.render({ id: 3, name: '编辑', is_disable: false, is_self_role: true })
    expect(mine.props.disabled).toBe(true)
    expect(mine.props.title).toBe('不能禁用当前登录账号正在使用的角色')

    // 编辑自己角色的权限会让当前页面与已注册路由失效, 两个权限按钮也禁用
    const myActions = actions.render({ id: 3, name: '编辑', is_self_role: true })
    expect(myActions[0].props.disabled).toBe(true)
    expect(myActions[1].props.disabled).toBe(true)
    expect(myActions[0].props.title).toBe('不能修改当前登录账号正在使用的角色权限')

    const otherActions = actions.render({ id: 4, name: '别人', is_self_role: false })
    expect(otherActions[0].props.disabled).toBe(false)
    expect(otherActions[1].props.disabled).toBe(false)

    const myDelete = actions.render({ id: 3, name: '编辑', is_self_role: true })[2]
    const deleteButton = myDelete.children.trigger()
    expect(deleteButton.props.disabled).toBe(true)
    expect(deleteButton.props.title).toBe('不能删除当前登录账号正在使用的角色')

    const other = switchCol.render({ id: 4, name: '别人', is_disable: false, is_self_role: false })
    expect(other.props.disabled).toBe(false)
    expect(actions.render({ id: 4, name: '别人', is_self_role: false })[2].children.trigger().props.disabled).toBe(false)
  })

  it('切换禁用会带上原有的资源与菜单权限', async () => {
    const wrapper = mountPage()
    const row = { id: 3, name: '编辑', label: 'editor', is_disable: false, resource_ids: [11], menu_ids: [1, 2] }

    await wrapper.vm.handleUpdateDisable(row)

    // 后端 UpdateRole 会整体替换关联, 不带上这两个字段等于清空该角色的权限
    expect(api.saveOrUpdateRole).toHaveBeenCalledWith({
      id: 3,
      name: '编辑',
      label: 'editor',
      is_disable: true,
      resource_ids: [11],
      menu_ids: [1, 2],
    })
    expect(row.is_disable).toBe(true)
  })

  // 只改一条记录的状态, 不该把用户送回第 1 页
  it('切换禁用后留在当前页', async () => {
    const refresh = vi.fn()
    const CrudTableStub = defineComponent({
      setup(_, { expose }) {
        expose({ refresh, handleSearch: vi.fn(), selections: [], tableData: [] })
        return () => h('div')
      },
    })
    const wrapper = mount(RolePage, {
      global: {
        stubs: {
          CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
          CrudTable: CrudTableStub,
        },
      },
    })

    await wrapper.vm.handleUpdateDisable({ id: 3, name: '编辑', label: 'editor', is_disable: false, resource_ids: [], menu_ids: [] })

    expect(refresh).toHaveBeenCalledWith(false)
  })

  it('切换禁用失败时不改变本地状态', async () => {
    api.saveOrUpdateRole.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    const row = { id: 3, name: '编辑', label: 'editor', is_disable: false }

    await wrapper.vm.handleUpdateDisable(row)

    expect(row.is_disable).toBe(false)
    expect(row.publishing).toBe(false)
  })
})
