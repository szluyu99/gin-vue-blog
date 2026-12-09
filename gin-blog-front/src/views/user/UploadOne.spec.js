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

  // 预览上的上传图标是 label 的装饰, 不是可操作元素: 读屏不该读出一个无名按钮
  it('预览上的上传图标只是装饰', () => {
    const wrapper = mount(UploadOne, { props: { preview: 'public/uploaded/a.jpg' } })
    const overlay = wrapper.find('.group.relative')

    expect(overlay.find('button').exists()).toBe(false)
    expect(overlay.find('[aria-hidden="true"]').exists()).toBe(true)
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
    vi.unstubAllEnvs()
  })

  // 部署到非默认 API 前缀时, 上传地址要跟着 VITE_API 走, 不能写死 /api
  it('上传地址跟随 VITE_API 配置', async () => {
    vi.stubEnv('VITE_API', '/blog/api/')
    const wrapper = mount(UploadOne)

    await wrapper.find('label').trigger('drop', {
      dataTransfer: { files: [new File(['x'], 'avatar.png', { type: 'image/png' })] },
    })

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0][0]).toBe('/blog/api/front/upload')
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

  it('超过 10MB 的图片不发请求, 直接提示', async () => {
    const wrapper = mount(UploadOne)
    const big = new File(['x'], 'big.png', { type: 'image/png' })
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 })
    await wrapper.find('label').trigger('drop', { dataTransfer: { files: [big] } })

    await vi.waitFor(() => expect(window.$message.error).toHaveBeenCalledWith('图片不能超过 10MB'))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('网关 413 返回 HTML 时给出明确提示, 不弹 JSON 解析错误', async () => {
    fetchMock.mockResolvedValue({ status: 413, json: () => Promise.reject(new SyntaxError('Unexpected token <')) })
    const wrapper = mount(UploadOne)
    await wrapper.find('label').trigger('drop', {
      dataTransfer: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
    })

    await vi.waitFor(() => expect(window.$message.error).toHaveBeenCalledWith('图片不能超过 10MB'))
    expect(wrapper.emitted('update:preview')).toBeFalsy()
  })

  // 弱网下选了 A 还没传完又选 B: 两个上传并发时后到响应可能覆盖成 A
  it('上传在途时忽略再次选择, 输入禁用并提示上传中', async () => {
    let resolve
    fetchMock.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mount(UploadOne)
    const label = wrapper.find('label')

    await label.trigger('drop', {
      dataTransfer: { files: [new File(['a'], 'a.png', { type: 'image/png' })] },
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.find('input[type="file"]').attributes('disabled')).toBeDefined()
    expect(label.attributes('aria-busy')).toBe('true')
    expect(wrapper.text()).toContain('上传中…')

    await label.trigger('drop', {
      dataTransfer: { files: [new File(['b'], 'b.png', { type: 'image/png' })] },
    })
    await wrapper.vm.$nextTick()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    resolve({ status: 200, json: async () => ({ code: 0, data: '/public/uploaded/a.png' }) })
    await vi.waitFor(() => expect(wrapper.emitted('update:preview')).toBeTruthy())
    expect(wrapper.emitted('update:preview')[0]).toEqual(['/public/uploaded/a.png'])
    expect(wrapper.find('input[type="file"]').attributes('disabled')).toBeUndefined()
  })
})

describe('头像上传的键盘可达性', () => {
  it('文件输入不再 display:none, 聚焦时有可见轮廓', () => {
    const wrapper = mount(UploadOne, { props: { preview: '' } })
    const input = wrapper.find('input[type="file"]')
    expect(input.classes()).toContain('sr-only')
    expect(input.classes()).not.toContain('hidden')
    expect(wrapper.find('label').classes()).toContain('focus-within:ring-2')
  })
})
