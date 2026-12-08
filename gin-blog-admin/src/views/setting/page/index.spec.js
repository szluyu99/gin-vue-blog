import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import PageSetting from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getPages: vi.fn(),
    saveOrUpdatePage: vi.fn().mockResolvedValue({ code: 0 }),
    deletePage: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

const pages = [
  { id: 1, name: '首页', label: 'home', cover: 'public/uploaded/home.jpg' },
  { id: 2, name: '归档', label: 'archive', cover: 'https://cdn.test/archive.png' },
]

function mountPage() {
  return mount(PageSetting, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

describe('页面管理', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getPages.mockReset().mockResolvedValue({ code: 0, data: pages })
    api.deletePage.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    window.$dialog = { confirm: ({ confirm }) => confirm() }
  })

  it('挂载后渲染页面列表', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageList).toHaveLength(2))

    expect(wrapper.text()).toContain('首页')
    expect(wrapper.text()).toContain('归档')
  })

  // 保存后的刷新可能和首屏加载同时在途, 慢回来的旧列表不能盖掉新列表
  it('旧请求慢回来时不覆盖后发的结果', async () => {
    const deferred = () => {
      let resolve
      const promise = new Promise((r) => {
        resolve = r
      })
      return { promise, resolve }
    }
    const oldReq = deferred()
    const newReq = deferred()
    api.getPages.mockReset()
      .mockReturnValueOnce(oldReq.promise)
      .mockReturnValueOnce(newReq.promise)

    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getPages).toHaveBeenCalledTimes(1))

    wrapper.vm.fetchData()
    await vi.waitFor(() => expect(api.getPages).toHaveBeenCalledTimes(2))

    newReq.resolve({ code: 0, data: [pages[1]] })
    await vi.waitFor(() => expect(wrapper.vm.pageList[0]?.id).toBe(2))

    oldReq.resolve({ code: 0, data: pages })
    await flushPromises()

    expect(wrapper.vm.pageList).toHaveLength(1)
    expect(wrapper.vm.pageList[0].id).toBe(2)
    expect(wrapper.vm.loading).toBe(false)
  })

  // 失败和「真的没有页面」要分开, 否则会误导管理员把页面重建一遍
  it('拉取失败时显示错误提示而不是空状态, 重试成功后恢复', async () => {
    api.getPages.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.vm.pageList).toEqual([])
    expect(wrapper.text()).toContain('页面列表没加载出来')
    expect(wrapper.text()).not.toContain('还没有页面')

    api.getPages.mockResolvedValue({ code: 0, data: pages })
    const retry = wrapper.findAll('button').find(b => b.text().includes('重新加载'))
    await retry.trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.vm.pageList).toHaveLength(2)
    expect(wrapper.text()).toContain('首页')
  })

  // 回归: 重试时先清 loadError 会让错误条消失、只剩空白, 看起来像页面真的没了
  it('重试在途时保持错误提示和按钮加载态', async () => {
    api.getPages.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getPages.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))

    expect(wrapper.text()).toContain('页面列表没加载出来')
    expect(wrapper.findAll('button').find(b => b.text().includes('加载中')).attributes('disabled')).toBeDefined()

    resolveRetry({ code: 0, data: pages })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).not.toContain('页面列表没加载出来')
  })

  it('后端返回空数据时列表不会变成 undefined', async () => {
    api.getPages.mockResolvedValue({ code: 0, data: null })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getPages).toHaveBeenCalled())
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.pageList).toEqual([])
  })

  // 编辑/删除是封面右上角两个独立按钮(以前藏在「···」下拉里, 浅色封面上看不见)
  it('点编辑按钮带上行数据, 点删除按钮调删除接口', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageList).toHaveLength(2))

    const editBtns = wrapper.findAll('button[title="编辑"]')
    const delBtns = wrapper.findAll('button[title="删除"]')
    expect(editBtns).toHaveLength(2)
    expect(delBtns).toHaveLength(2)

    await editBtns[0].trigger('click')
    expect(wrapper.vm.modalForm).toMatchObject({ id: 1, label: 'home' })

    await delBtns[1].trigger('click')
    await vi.waitFor(() => expect(api.deletePage).toHaveBeenCalled())
    expect(api.deletePage).toHaveBeenCalledWith(JSON.stringify([2]))
  })

  // 弹窗没打开时 UploadOne 还没挂载
  it('弹窗未打开时刷新预览图不会抛异常', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.pageList).toHaveLength(2))

    expect(() => wrapper.vm.refreshImg('public/uploaded/x.png')).not.toThrow()
  })
})
