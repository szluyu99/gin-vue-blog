import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAuthStore, useUserStore } from '@/store'
import ProfilePage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getUserInfo: vi.fn(),
    updateCurrent: vi.fn().mockResolvedValue({ code: 0 }),
    updateCurrentPassword: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

const remoteUser = {
  id: 1,
  nickname: '管理员',
  avatar: 'public/uploaded/a.png',
  intro: '简介',
  website: 'https://a.com',
}

function mountPage() {
  return mount(ProfilePage, {
    global: { stubs: { CommonPage: { template: '<div><slot /></div>' } } },
  })
}

// NTabs 只渲染激活的那个面板, 「修改密码」表单在未激活时挂不上 ref,
// 这里塞一个"校验通过"的表单 ref, 直接验证 updatePassword 自己的逻辑
function passValidation(wrapper) {
  wrapper.vm.passwordFormRef = { validate: cb => cb(null) }
}

describe('个人中心', () => {
  let forceOffline

  beforeEach(() => {
    setActivePinia(createPinia())
    // 个人中心只有登录后才能进; 用户资料的请求也只在当前会话里才写入
    useAuthStore().setLoggedIn()
    forceOffline = vi.spyOn(useAuthStore(), 'forceOffline').mockImplementation(() => {})
    api.getUserInfo.mockReset().mockResolvedValue({ code: 0, data: { ...remoteUser } })
    api.updateCurrent.mockReset().mockResolvedValue({ code: 0 })
    api.updateCurrentPassword.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    window.$dialog = { confirm: vi.fn() }
  })

  // naive-ui 2.45.3 用 tab prop 渲染不出标签文字, 页面改用 #tab 插槽
  it('标签显示修改信息 / 修改密码', async () => {
    const wrapper = mountPage()

    await vi.waitFor(() => expect(
      wrapper.findAll('.n-tabs-tab__label').map(e => e.text()),
    ).toEqual(['修改信息', '修改密码']))
  })

  it('挂载后用接口数据同步表单', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))

    expect(api.getUserInfo).toHaveBeenCalled()
    expect(wrapper.vm.infoForm.website).toBe('https://a.com')
  })

  // 回归: 资料回来前表单里是 store 里的旧快照, 这时保存会把空简介 / 旧头像写回去
  it('资料返回前显示加载中, 不渲染可提交的表单', async () => {
    let resolve
    api.getUserInfo.mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountPage()

    await vi.waitFor(() => expect(wrapper.vm.profileLoading).toBe(true))
    expect(wrapper.text()).toContain('个人信息加载中')
    expect(wrapper.text()).not.toContain('修改密码')

    resolve({ code: 0, data: { ...remoteUser } })
    await vi.waitFor(() => expect(wrapper.text()).toContain('修改密码'))
    expect(wrapper.vm.profileLoading).toBe(false)
  })

  // 回归: 表单校验是异步的, 连点「修改」两个校验回调都会走到发请求
  it('连点修改只提交一次', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))

    let resolve
    api.updateCurrent.mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    wrapper.vm.infoForm.nickname = '新昵称'
    wrapper.vm.updateProfile()
    wrapper.vm.updateProfile()
    await vi.waitFor(() => expect(api.updateCurrent).toHaveBeenCalled())

    resolve({ code: 0 })
    await vi.waitFor(() => expect(wrapper.vm.infoLoading).toBe(false))
    expect(api.updateCurrent).toHaveBeenCalledTimes(1)
  })

  // 资料拉不下来时不能显示一份空表单, 让人以为资料被清空了
  it('接口失败时显示错误提示, 不渲染空表单', async () => {
    api.getUserInfo.mockRejectedValue(new Error('boom'))

    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.profileError).toBe(true))

    expect(wrapper.text()).toContain('个人信息没加载出来')
    expect(wrapper.text()).not.toContain('修改密码')

    // 修好之后点「重新加载」能把表单带回来
    api.getUserInfo.mockResolvedValue({ code: 0, data: { ...remoteUser } })
    const retry = wrapper.findAll('button').find(b => b.text().includes('重新加载'))
    await retry.trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('修改密码'))
    expect(wrapper.vm.profileError).toBe(false)
  })

  // 回归 A12: 表单里的 avatar 必须是库里的原始值, 不能是跑过 convertImgUrl 的展示地址,
  // 否则提交时会把展示用地址(空头像时是占位图)写回库
  it('表单里的头像是原始相对路径, 不是展示用地址', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))

    const store = useUserStore()
    expect(store.avatar).toBe('/api/thumb?name=a.png&w=160') // getter 转成缩略图
    expect(wrapper.vm.infoForm.avatar).toBe('public/uploaded/a.png') // 表单里是原始值
  })

  it('保存资料提交表单并刷新用户信息', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))
    api.getUserInfo.mockClear()

    wrapper.vm.infoForm.nickname = '新昵称'
    await wrapper.vm.updateProfile()
    await vi.waitFor(() => expect(api.updateCurrent).toHaveBeenCalled())

    expect(api.updateCurrent).toHaveBeenCalledWith(
      expect.objectContaining({ nickname: '新昵称', avatar: 'public/uploaded/a.png' }),
    )
    expect(window.$message.success).toHaveBeenCalledWith('更新成功!')
    expect(api.getUserInfo).toHaveBeenCalled()
  })

  it('保存资料失败不提示成功', async () => {
    api.updateCurrent.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))

    await wrapper.vm.updateProfile()
    await vi.waitFor(() => expect(api.updateCurrent).toHaveBeenCalled())

    expect(window.$message.success).not.toHaveBeenCalled()
  })

  it('改密码成功后清空表单', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))

    passValidation(wrapper)
    wrapper.vm.passwordForm = { old_password: '123456', new_password: 'abcdef', confirm_password: 'abcdef' }
    await wrapper.vm.updatePassword()
    await vi.waitFor(() => expect(api.updateCurrentPassword).toHaveBeenCalled())

    expect(api.updateCurrentPassword).toHaveBeenCalledWith(
      expect.objectContaining({ old_password: '123456', new_password: 'abcdef' }),
    )
    expect(wrapper.vm.passwordForm.old_password).toBe('')
    // 后端改密会撤销所有 token: 主动退出并提示原因, 不让下一次点击才被踢
    expect(window.$message.success).toHaveBeenCalledWith('密码已修改，请重新登录')
    expect(forceOffline).toHaveBeenCalled()
  })

  it('改密码失败不提示成功也不清空表单', async () => {
    api.updateCurrentPassword.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))

    passValidation(wrapper)
    wrapper.vm.passwordForm = { old_password: '123456', new_password: 'abcdef', confirm_password: 'abcdef' }
    await wrapper.vm.updatePassword()
    await vi.waitFor(() => expect(api.updateCurrentPassword).toHaveBeenCalled())

    expect(window.$message.success).not.toHaveBeenCalled()
    expect(forceOffline).not.toHaveBeenCalled()
    expect(wrapper.vm.passwordForm.old_password).toBe('123456')
  })

  // 资料和改密都是手填的, 切菜单 / 关页签前要提醒; 保存成功后回到干净状态
  it('资料有未保存修改时离开会确认, 保存后不再提示', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))
    expect(wrapper.vm.confirmLeave()).toBe(true)

    wrapper.vm.infoForm.nickname = '新昵称'
    await wrapper.vm.$nextTick()
    let options
    window.$dialog.confirm = vi.fn((o) => {
      options = o
    })
    const leaving = wrapper.vm.confirmLeave()
    expect(window.$dialog.confirm).toHaveBeenCalled()
    options.cancel()
    await expect(leaving).resolves.toBe(false)

    await wrapper.vm.updateProfile()
    await vi.waitFor(() => expect(api.updateCurrent).toHaveBeenCalled())
    expect(wrapper.vm.confirmLeave()).toBe(true)
  })

  it('改密表单填过内容也算未保存', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))

    wrapper.vm.passwordForm.new_password = 'abcdef'
    await wrapper.vm.$nextTick()
    let options
    window.$dialog.confirm = vi.fn((o) => {
      options = o
    })
    const leaving = wrapper.vm.confirmLeave()
    expect(window.$dialog.confirm).toHaveBeenCalled()
    options.confirm()
    await expect(leaving).resolves.toBe(true)
  })

  // 回归: 保存请求在途时表单还能编辑, 以前成功后读实时表单,
  // 会把没发出去的新内容也记成已保存, 之后离开不再提醒
  it('保存期间的输入仍算未保存', async () => {
    let resolveSave
    api.updateCurrent.mockReset().mockReturnValue(new Promise((r) => {
      resolveSave = r
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.infoForm.nickname).toBe('管理员'))

    wrapper.vm.infoForm.nickname = '要保存的昵称'
    wrapper.vm.infoFormRef = { validate: cb => cb(null) }
    wrapper.vm.updateProfile()
    await vi.waitFor(() => expect(api.updateCurrent).toHaveBeenCalled())

    wrapper.vm.infoForm.intro = '保存期间写的简介'
    resolveSave({ code: 0 })
    await vi.waitFor(() => expect(wrapper.vm.infoLoading).toBe(false))

    expect(wrapper.vm.isDirty).toBe(true)
  })
})
