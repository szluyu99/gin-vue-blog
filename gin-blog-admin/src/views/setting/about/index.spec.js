import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import AboutPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getAbout: vi.fn(),
    updateAbout: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

// md-editor-v3 在 jsdom 下初始化较重, 用桩替掉, 只关心 v-model 的值
vi.mock('md-editor-v3', () => ({
  MdEditor: { name: 'MdEditor', props: ['modelValue', 'theme', 'onUploadImg'], template: '<div class="md-editor-stub" />' },
}))
vi.mock('md-editor-v3/lib/style.css', () => ({}))

function mountPage() {
  return mount(AboutPage, {
    global: { stubs: { CommonPage: { template: '<div><slot /></div>' } } },
  })
}

describe('关于我', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    api.getAbout.mockReset().mockResolvedValue({ code: 0, data: '# 关于我' })
    api.updateAbout.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
  })

  it('挂载后填充内容', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.aboutContent).toBe('# 关于我'))
  })

  // 编辑器是空的, 直接保存会把线上的「关于我」清掉
  it('拉取失败时显示错误提示, 不渲染编辑器和保存按钮, 重试成功后恢复', async () => {
    api.getAbout.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('关于我的内容没加载出来')
    expect(wrapper.findAll('button').filter(b => b.text().includes('保存'))).toHaveLength(0)
    expect(wrapper.findComponent({ name: 'MdEditor' }).exists()).toBe(false)
    expect(wrapper.vm.aboutContent).toBe('')

    api.getAbout.mockResolvedValue({ code: 0, data: '# 关于我' })
    const retry = wrapper.findAll('button').find(b => b.text().includes('重新加载'))
    await retry.trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.vm.aboutContent).toBe('# 关于我')
    expect(wrapper.text()).not.toContain('关于我的内容没加载出来')
  })

  it('后端返回 null 时内容是空串而不是 null', async () => {
    api.getAbout.mockResolvedValue({ code: 0, data: null })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getAbout).toHaveBeenCalled())
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.aboutContent).toBe('')
  })

  // 加载完成前编辑器是空的, 这期间不能编辑、保存, 否则会把线上内容清掉
  it('加载完成前不渲染编辑器和保存按钮', async () => {
    let resolveGet
    api.getAbout.mockImplementation(() => new Promise((resolve) => {
      resolveGet = resolve
    }))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.vm.loadingAbout).toBe(true)
    expect(wrapper.text()).toContain('关于我的内容加载中')
    expect(wrapper.findComponent({ name: 'MdEditor' }).exists()).toBe(false)
    expect(wrapper.findAll('button').filter(b => b.text().includes('保存'))).toHaveLength(0)

    await wrapper.vm.handleSave()
    expect(api.updateAbout).not.toHaveBeenCalled()

    resolveGet({ code: 0, data: '# 关于我' })
    await vi.waitFor(() => expect(wrapper.vm.loadingAbout).toBe(false))
    expect(wrapper.vm.aboutContent).toBe('# 关于我')
    expect(wrapper.findComponent({ name: 'MdEditor' }).exists()).toBe(true)
  })

  it('保存提交当前内容并复位按钮 loading', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.aboutContent).toBe('# 关于我'))

    wrapper.vm.aboutContent = '# 改过了'
    await wrapper.vm.handleSave()

    expect(api.updateAbout).toHaveBeenCalledWith({ content: '# 改过了' })
    expect(window.$message.success).toHaveBeenCalledWith('更新成功')
    expect(wrapper.vm.btnLoading).toBe(false)
  })

  it('保存请求在途时再点一次不会重复提交', async () => {
    let resolveRequest
    api.updateAbout.mockImplementation(() => new Promise((resolve) => {
      resolveRequest = resolve
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.aboutContent).toBe('# 关于我'))

    wrapper.vm.aboutContent = '# 改过了'
    const first = wrapper.vm.handleSave()
    const second = wrapper.vm.handleSave()

    expect(api.updateAbout).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.btnLoading).toBe(true)

    resolveRequest({ code: 0 })
    await Promise.all([first, second])

    expect(window.$message.success).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.btnLoading).toBe(false)
  })

  it('保存失败不提示成功, loading 也要复位', async () => {
    api.updateAbout.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.aboutContent).toBe('# 关于我'))

    await wrapper.vm.handleSave()

    expect(window.$message.success).not.toHaveBeenCalled()
    expect(wrapper.vm.btnLoading).toBe(false)
  })

  it('编辑器跟随后台明暗', async () => {
    const { useThemeStore } = await import('@/store')
    const store = useThemeStore()
    store.setMode('dark')
    const wrapper = mountPage()
    await flushPromises()
    const editor = wrapper.findComponent({ name: 'MdEditor' })
    expect(editor.props('theme')).toBe('dark')
    store.setMode('light')
    await flushPromises()
    expect(editor.props('theme')).toBe('light')
  })

  it('编辑器能上传图片, 插入站内地址', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ json: () => Promise.resolve({ code: 0, data: '/public/uploaded/a.png' }) })
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountPage()
    await flushPromises()
    const upload = wrapper.findComponent({ name: 'MdEditor' }).props('onUploadImg')
    expect(typeof upload).toBe('function')
    const callback = vi.fn()
    await upload([new File(['x'], 'a.png', { type: 'image/png' })], callback)
    expect(fetchMock).toHaveBeenCalledWith('/api/upload', expect.objectContaining({ method: 'POST', credentials: 'include' }))
    expect(callback.mock.calls[0][0][0]).toContain('/public/uploaded/a.png')
    vi.unstubAllGlobals()
  })

  it('改了没保存时离开要确认, 保存后不再拦', async () => {
    const confirm = vi.fn()
    window.$dialog = { confirm }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.aboutContent).toBe('# 关于我'))
    expect(wrapper.vm.confirmLeave()).toBe(true)

    wrapper.vm.aboutContent = '# 关于我\n新增一段'
    const ev = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)

    const leaving = wrapper.vm.confirmLeave()
    confirm.mock.calls[0][0].confirm()
    await expect(leaving).resolves.toBe(true)

    await wrapper.vm.handleSave()
    expect(wrapper.vm.confirmLeave()).toBe(true)
    wrapper.unmount()
  })
})
