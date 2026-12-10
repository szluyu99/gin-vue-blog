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

  // 演示站没有后端: 直接提示, 不发起请求
  it('mock 演示站里直接提示不支持上传', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true')
    window.$message.info = vi.fn()
    const callback = vi.fn()
    await uploadEditorImages([file('a.png')], callback)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalledWith('演示站不支持上传图片')
    expect(callback).toHaveBeenCalledWith([])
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

  // 回归: 原来用 Promise.all, 一张失败就 callback([]), 已经传成功的几张也插不进去
  it('部分图片失败时, 成功的仍然插入并按原顺序返回', async () => {
    fetchMock.mockImplementation(async (url, { body }) => {
      const name = body.get('file').name
      if (name === 'bad.png') {
        return { status: 200, json: async () => ({ code: 9002, message: '不支持的图片格式' }) }
      }
      return { status: 200, json: async () => ({ code: 0, data: `public/uploaded/${name}` }) }
    })
    const callback = vi.fn()

    await uploadEditorImages([file('a.png'), file('bad.png'), file('c.png')], callback)

    expect(callback).toHaveBeenCalledWith(['/public/uploaded/a.png', '/public/uploaded/c.png'])
    expect(window.$message.error).toHaveBeenCalledWith('已插入 2 张图片，1 张上传失败：不支持的图片格式')
  })

  it('全部失败时不插入图片, 只弹第一张的错误', async () => {
    let n = 0
    fetchMock.mockImplementation(async () => {
      n++
      return { status: 200, json: async () => ({ code: 9002, message: `第 ${n} 张失败` }) }
    })
    const callback = vi.fn()

    await uploadEditorImages([file('a.png'), file('b.png')], callback)

    expect(callback).toHaveBeenCalledWith([])
    expect(window.$message.error).toHaveBeenCalledTimes(1)
  })
})
