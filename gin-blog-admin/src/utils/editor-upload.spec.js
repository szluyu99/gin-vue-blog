import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { uploadEditorImages } from './editor-upload'

function file(name, size = 10) {
  const f = new File(['x'], name, { type: 'image/png' })
  Object.defineProperty(f, 'size', { value: size })
  return f
}

describe('uploadEditorImages', () => {
  let fetchMock
  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    window.$message = { error: vi.fn() }
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('上传地址跟随 VITE_BASE_API 配置', async () => {
    vi.stubEnv('VITE_BASE_API', '/blog/api/')
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({ code: 0, data: 'public/uploaded/a.png' }) })
    await uploadEditorImages([file('a.png')], vi.fn())
    expect(fetchMock.mock.calls[0][0]).toBe('/blog/api/upload')
  })

  it('上传成功后插入站内地址', async () => {
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({ code: 0, data: 'public/uploaded/a.png' }) })
    const callback = vi.fn()
    await uploadEditorImages([file('a.png')], callback)
    expect(callback).toHaveBeenCalledWith(['/public/uploaded/a.png'])
  })

  it('有一张超过 10MB 就不发请求', async () => {
    const callback = vi.fn()
    await uploadEditorImages([file('a.png'), file('big.png', 11 * 1024 * 1024)], callback)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(window.$message.error).toHaveBeenCalledWith('图片不能超过 10MB')
    expect(callback).toHaveBeenCalledWith([])
  })

  it('网关 413 返回 HTML 时提示大小, 而不是 JSON 解析错误', async () => {
    fetchMock.mockResolvedValue({ status: 413, json: () => Promise.reject(new SyntaxError('Unexpected token <')) })
    const callback = vi.fn()
    await uploadEditorImages([file('a.png')], callback)
    expect(window.$message.error).toHaveBeenCalledWith('图片不能超过 10MB')
    expect(callback).toHaveBeenCalledWith([])
  })

  it('业务错误弹后端给的提示', async () => {
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({ code: 9002, message: '不支持的图片格式' }) })
    await uploadEditorImages([file('a.png')], vi.fn())
    expect(window.$message.error).toHaveBeenCalledWith('不支持的图片格式')
  })
})
