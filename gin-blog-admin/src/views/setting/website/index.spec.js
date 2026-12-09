import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import WebsitePage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getConfig: vi.fn(),
    updateConfig: vi.fn(),
  },
}))

const remoteConfig = {
  website_name: '线上的站名',
  website_author: '线上的作者',
  website_intro: '线上的简介',
  qq: '10000',
  is_comment_review: 'true',
}

function mountPage() {
  return mount(WebsitePage, {
    global: { stubs: { CommonPage: { template: '<div><slot /></div>' } } },
  })
}

describe('网站管理', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getConfig.mockReset().mockResolvedValue({ code: 0, data: { ...remoteConfig } })
    api.updateConfig.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    window.$loadingBar = { start: vi.fn(), finish: vi.fn(), error: vi.fn() }
    window.$dialog = { confirm: vi.fn() }
  })

  // naive-ui 2.45.3 用 tab prop 渲染不出标签文字, 页面改用 #tab 插槽
  it('标签显示网站信息 / 社交信息 / 其他设置 / 桌宠', async () => {
    const wrapper = mountPage()

    await vi.waitFor(() => expect(
      wrapper.findAll('.n-tabs-tab__label').map(e => e.text()),
    ).toEqual(['网站信息', '社交信息', '其他设置', '桌宠']))
  })

  // 配置在途时表单还是默认值, 这期间不能让用户编辑、保存, 否则会覆盖线上配置
  it('配置加载完成前不渲染表单', async () => {
    let resolveGet
    api.getConfig.mockImplementation(() => new Promise((resolve) => {
      resolveGet = resolve
    }))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.vm.loading).toBe(true)
    expect(wrapper.text()).toContain('站点配置加载中')
    expect(wrapper.findAll('button').filter(b => b.text().includes('确认'))).toHaveLength(0)

    await wrapper.vm.handleSave({ validate: cb => cb(null) })
    expect(api.updateConfig).not.toHaveBeenCalled()

    resolveGet({ code: 0, data: { ...remoteConfig } })
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.vm.form.website_name).toBe('线上的站名')
  })

  // 一组配置几十项, 改完忘点「确认」就切走会全丢
  it('改过配置后离开会弹确认, 取消就留下', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    expect(wrapper.vm.confirmLeave()).toBe(true)

    wrapper.vm.form.website_name = '改过的站名'
    await wrapper.vm.$nextTick()
    const result = wrapper.vm.confirmLeave()
    expect(window.$dialog.confirm).toHaveBeenCalled()
    window.$dialog.confirm.mock.calls[0][0].cancel()
    await expect(result).resolves.toBe(false)
  })

  it('保存成功后不再提示离开', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    wrapper.vm.form.website_name = '改过的站名'
    await wrapper.vm.handleSave({ validate: cb => cb(null) })
    await vi.waitFor(() => expect(api.updateConfig).toHaveBeenCalled())

    expect(wrapper.vm.confirmLeave()).toBe(true)
  })

  it('保存请求在途时连点只提交一次', async () => {
    let resolveSave
    api.updateConfig.mockReset().mockReturnValue(new Promise((r) => {
      resolveSave = r
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    const formInst = { validate: cb => cb(null) }
    wrapper.vm.handleSave(formInst)
    wrapper.vm.handleSave(formInst)
    await flushPromises()
    expect(api.updateConfig).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.saving).toBe(true)

    resolveSave({ code: 0 })
    await vi.waitFor(() => expect(wrapper.vm.saving).toBe(false))

    wrapper.vm.handleSave(formInst)
    await flushPromises()
    expect(api.updateConfig).toHaveBeenCalledTimes(2)
  })

  it('配置没加载出来时不算有改动', async () => {
    api.getConfig.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.vm.confirmLeave()).toBe(true)
  })

  it('挂载后用后端配置填充表单', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    expect(api.getConfig).toHaveBeenCalled()
    expect(wrapper.vm.form.qq).toBe('10000')
  })

  // 配置表为空时后端返回 {}, 直接赋值会把表单默认值清成空白
  it('后端返回空配置时保留表单默认值', async () => {
    api.getConfig.mockResolvedValue({ code: 0, data: {} })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getConfig).toHaveBeenCalled())
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.form.website_name).toBe('阵、雨的个人博客')
    // 审核开关要和数据库里的种子值一致: 后端 GetConfigBool 只认 "true" / "false"
    expect(wrapper.vm.form.is_comment_review).toBe('true')
    expect(wrapper.vm.form.is_message_review).toBe('true')
  })

  // 失败时不能显示默认表单: 直接点保存会把线上的站名、简介、审核开关覆盖掉
  it('拉取配置失败时显示错误提示, 不渲染表单, 重试成功后恢复', async () => {
    api.getConfig.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('站点配置没加载出来')
    expect(wrapper.text()).not.toContain('网站名称')
    expect(wrapper.text()).not.toContain('确认')
    expect(wrapper.vm.form.website_name).toBe('阵、雨的个人博客')

    api.getConfig.mockResolvedValue({ code: 0, data: { ...remoteConfig } })
    const retry = wrapper.findAll('button').find(b => b.text().includes('重新加载'))
    await retry.trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).toContain('网站名称')
    expect(wrapper.vm.form.website_name).toBe('线上的站名')
  })

  // 邮件提醒默认关闭, 打开需要先配好 SMTP; 后端存的是字符串
  it('评论邮件提醒读取后端配置, 空配置时默认关闭', async () => {
    api.getConfig.mockResolvedValue({ code: 0, data: { is_email_notify: 'true' } })
    let wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.is_email_notify).toBe('true'))

    api.getConfig.mockResolvedValue({ code: 0, data: {} })
    wrapper = mountPage()
    await vi.waitFor(() => expect(api.getConfig).toHaveBeenCalledTimes(2))
    expect(wrapper.vm.form.is_email_notify).toBe('false')
  })

  // 老库里还没有 is_desk_pet 这一行: 不能因为整体替换把默认值弄丢, 单选一个都不选中
  it('库里缺少新开关时保留默认值, 桌宠默认开启', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))
    expect(wrapper.vm.form.is_desk_pet).toBe('true')
    expect(wrapper.vm.form.desk_pet_skin).toBe('girl')
    expect(wrapper.vm.form.live2d_model).toBe('')

    api.getConfig.mockResolvedValue({ code: 0, data: { ...remoteConfig, is_desk_pet: 'false' } })
    const closed = mountPage()
    await vi.waitFor(() => expect(closed.vm.form.is_desk_pet).toBe('false'))
  })

  it('保存提交当前表单并提示成功', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    wrapper.vm.form.website_name = '改过的站名'
    // handleSave 现在按 tab 收 ref: 三个表单原来都叫 formRef, 互相覆盖
    wrapper.vm.handleSave(wrapper.vm.basicFormRef)
    await vi.waitFor(() => expect(api.updateConfig).toHaveBeenCalled())

    expect(api.updateConfig).toHaveBeenCalledWith(
      expect.objectContaining({ website_name: '改过的站名', qq: '10000' }),
    )
    expect(window.$message.success).toHaveBeenCalledWith('博客信息更新成功')
    expect(window.$loadingBar.finish).toHaveBeenCalled()
  })

  it('保存失败时走 loadingBar.error, 不提示成功', async () => {
    api.updateConfig.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    wrapper.vm.handleSave(wrapper.vm.basicFormRef)
    await vi.waitFor(() => expect(window.$loadingBar.error).toHaveBeenCalled())

    expect(window.$message.success).not.toHaveBeenCalled()
  })
})

describe('桌宠配置项', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getConfig.mockReset().mockResolvedValue({ code: 0, data: { ...remoteConfig } })
    api.updateConfig.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    window.$loadingBar = { start: vi.fn(), finish: vi.fn(), error: vi.fn() }
  })

  it('填外链会被 CSP 拦: Live2D 模型只收站内路径', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    expect(wrapper.vm.live2dInvalid).toBe(false) // 默认留空不算错
    wrapper.vm.form.live2d_model = '/live2d/a/a.model3.json'
    expect(wrapper.vm.live2dInvalid).toBe(false)

    wrapper.vm.form.live2d_model = 'https://cdn.example.com/a.model3.json'
    expect(wrapper.vm.live2dInvalid).toBe(true)
    expect(wrapper.vm.live2dFeedback).toContain('站内路径')

    wrapper.vm.form.live2d_model = '  '
    expect(wrapper.vm.live2dInvalid).toBe(false)
  })

  // 红框只是展示, 以前不影响保存: 外链会写进库, 前台加载失败后悄悄退回看板娘
  it('live2d 模型填外链时拒绝保存', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    wrapper.vm.form.desk_pet_skin = 'live2d'
    wrapper.vm.form.live2d_model = 'https://cdn.example.com/a.model3.json'
    wrapper.vm.handleSave({ validate: cb => cb(null) })

    expect(api.updateConfig).not.toHaveBeenCalled()
    expect(window.$message.error).toHaveBeenCalledWith('Live2D 模型要填站内路径（以 / 开头）')

    // 改成站内路径后可以正常保存
    wrapper.vm.form.live2d_model = '/live2d/a/a.model3.json'
    wrapper.vm.handleSave({ validate: cb => cb(null) })
    await vi.waitFor(() => expect(api.updateConfig).toHaveBeenCalled())
  })

  it('自定义台词按非空行计数, 和前台口径一致', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    expect(wrapper.vm.lineCount).toBe(0)
    wrapper.vm.form.desk_pet_lines = '第一句\n\n  第二句  \r\n第三句'
    expect(wrapper.vm.lineCount).toBe(3)
    wrapper.vm.form.desk_pet_lines = '   \n\n'
    expect(wrapper.vm.lineCount).toBe(0)
  })

  // 回归: 保存请求在途时输入框还能编辑, 以前成功回调读实时表单,
  // 会把没发出去的新内容也记成已保存, 切走时不再提醒
  it('保存期间的输入仍算未保存', async () => {
    let resolveSave
    api.updateConfig.mockReset().mockReturnValue(new Promise((r) => {
      resolveSave = r
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.form.website_name).toBe('线上的站名'))

    wrapper.vm.form.website_name = '要保存的站名'
    wrapper.vm.handleSave({ validate: cb => cb(null) })
    await vi.waitFor(() => expect(api.updateConfig).toHaveBeenCalled())

    // 请求还没回来, 用户又改了另一个字段
    wrapper.vm.form.website_author = '保存期间改的作者'
    resolveSave({ code: 0 })
    await vi.waitFor(() => expect(wrapper.vm.saving).toBe(false))

    expect(wrapper.vm.isDirty).toBe(true)
  })
})
