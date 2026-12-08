import { mount } from '@vue/test-utils'
import { NUpload } from 'naive-ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import UploadOne from './UploadOne.vue'

function mountUpload() {
  return mount(UploadOne, { props: { preview: '' } })
}

describe('uploadOne', () => {
  beforeEach(() => {
    window.$message = { error: vi.fn() }
  })

  // NUpload 对 413 只触发 error, 不触发 finish: 原来没绑 error, 用户看不到任何提示
  it('413 时提示图片大小, 而不是静默失败', async () => {
    const wrapper = mountUpload()
    wrapper.findComponent(NUpload).vm.$emit('error', {
      event: { target: { status: 413, response: '<html>413 Request Entity Too Large</html>' } },
    })
    await wrapper.vm.$nextTick()

    expect(window.$message.error).toHaveBeenCalledWith('图片不能超过 10MB')
    expect(wrapper.vm.uploading).toBe(false)
  })

  it('网络错误没有响应体时给出通用失败提示', async () => {
    const wrapper = mountUpload()
    wrapper.findComponent(NUpload).vm.$emit('error', { event: {} })
    await wrapper.vm.$nextTick()

    expect(window.$message.error).toHaveBeenCalledWith('图片上传失败')
    expect(wrapper.vm.uploading).toBe(false)
  })

  it('上传在途时禁用选择, finish 后恢复并更新预览', async () => {
    const wrapper = mountUpload()
    const upload = wrapper.findComponent(NUpload)

    upload.vm.$emit('start', { file: {} })
    await wrapper.vm.$nextTick()
    expect(upload.props('disabled')).toBe(true)
    expect(wrapper.vm.uploading).toBe(true)

    upload.vm.$emit('finish', {
      event: { target: { status: 200, response: JSON.stringify({ code: 0, data: 'public/uploaded/a.png' }) } },
    })
    await wrapper.vm.$nextTick()

    expect(upload.props('disabled')).toBe(false)
    expect(wrapper.vm.previewImg).toBe('public/uploaded/a.png')
    expect(wrapper.emitted('update:preview')?.[0]).toEqual(['public/uploaded/a.png'])
  })

  // 弹窗取消后 XHR 仍在跑: 晚到的回调不能再提示或写进调用方当前的表单
  it('组件卸载后晚到的上传回调不再提示或 emit', async () => {
    const wrapper = mountUpload()
    const upload = wrapper.findComponent(NUpload)
    // NUpload 的 finish / error 回调是组件卸载前就注册好的, XHR 回来时直接调用
    const { onFinish, onError } = upload.vm.$.vnode.props
    wrapper.unmount()

    onError({ event: {} })
    onFinish({
      event: { target: { status: 200, response: JSON.stringify({ code: 0, data: 'public/uploaded/late.png' }) } },
    })
    await new Promise(r => setTimeout(r, 0))

    expect(window.$message.error).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:preview')).toBeUndefined()
  })

  // 回归: 同一个组件用在头像 / 封面 / 图标上, 替代文字原来写死成「文章封面」,
  // 读屏会把个人中心的头像念成文章封面
  it('预览图的替代文字由调用方决定', () => {
    const avatar = mount(UploadOne, { props: { preview: 'public/uploaded/a.png', alt: '头像' } })
    expect(avatar.find('img').attributes('alt')).toBe('头像')

    const plain = mount(UploadOne, { props: { preview: 'public/uploaded/a.png' } })
    expect(plain.find('img').attributes('alt')).toBe('上传的图片')
  })
})
