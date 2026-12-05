import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import UploadOne from './UploadOne.vue'

describe('uploadOne', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('preview 后到时也能显示出来', async () => {
    // 回归 FE1: 父组件的 avatar 来自 onMounted 里的异步 getUserInfo,
    // 一定晚于本组件创建。不 watch props 就会永远停在初始值
    const wrapper = mount(UploadOne, { props: { preview: '' } })
    expect(wrapper.find('img').exists()).toBe(false)

    await wrapper.setProps({ preview: 'public/uploaded/a.jpg' })

    const img = wrapper.find('img')
    expect(img.exists()).toBe(true)
    // FE4: 根相对路径, 不能拼 localhost
    expect(img.attributes('src')).toBe('/public/uploaded/a.jpg')
  })

  it('http 开头的头像原样展示', async () => {
    const wrapper = mount(UploadOne, { props: { preview: 'https://cdn.test/a.png' } })
    expect(wrapper.find('img').attributes('src')).toBe('https://cdn.test/a.png')
  })
})

describe('拖拽上传头像', () => {
  let fetchMock

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ code: 0, data: '/public/uploaded/avatar.png' }),
    })
    vi.stubGlobal('fetch', fetchMock)
    window.$message = { error: vi.fn(), info: vi.fn(), success: vi.fn() }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('拖拽图片上传成功后回传预览地址', async () => {
    const wrapper = mount(UploadOne)
    const label = wrapper.find('label')

    await label.trigger('dragenter')
    expect(label.classes()).toContain('border-solid')

    await label.trigger('drop', {
      dataTransfer: { files: [new File(['x'], 'avatar.png', { type: 'image/png' })] },
    })

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0][0]).toBe('/api/front/upload')
    await vi.waitFor(() => expect(wrapper.emitted('update:preview')).toBeTruthy())
    expect(wrapper.emitted('update:preview')[0]).toEqual(['/public/uploaded/avatar.png'])
    // 拖拽状态在放下后复位
    expect(label.classes()).toContain('border-dashed')
  })

  it('拖进来的不是图片时只提示, 不发请求', async () => {
    const wrapper = mount(UploadOne)

    await wrapper.find('label').trigger('drop', {
      dataTransfer: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] },
    })
    await wrapper.vm.$nextTick()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(window.$message.error).toHaveBeenCalledWith('只支持 JPG / PNG / GIF / WebP / BMP 图片')
  })
})
