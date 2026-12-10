import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiUrl, avatarUrl, convertImgUrl, formatDate, formatJson, IMG_PLACEHOLDER, parseJson, setupThemeVars, thumbUrl } from '@/utils'

describe('apiUrl', () => {
  afterEach(() => vi.unstubAllEnvs())

  // NUpload 的 action、编辑器上传、文章导入 / 导出都绕开 axios, 也要跟随 VITE_BASE_API
  it('跟随 VITE_BASE_API 配置, 拼接时不会出现双斜杠', () => {
    expect(apiUrl('/upload')).toBe('/api/upload')
    vi.stubEnv('VITE_BASE_API', '/blog/api/')
    expect(apiUrl('upload')).toBe('/blog/api/upload')
    expect(apiUrl('/article/import')).toBe('/blog/api/article/import')
  })
})

describe('convertImgUrl', () => {
  // 占位图从 dummyimage.com 换成内联 SVG: 图片本身挂了之后, 兜底不该再依赖一次外网
  it('空值返回内联占位图, 不请求外网', () => {
    expect(convertImgUrl('')).toBe(IMG_PLACEHOLDER)
    expect(convertImgUrl(undefined)).toBe(IMG_PLACEHOLDER)
    expect(convertImgUrl(null)).toBe(IMG_PLACEHOLDER)
    expect(IMG_PLACEHOLDER.startsWith('data:image/svg+xml')).toBe(true)
  })

  it('网络地址原样返回', () => {
    expect(convertImgUrl('https://cdn.test/a.png')).toBe('https://cdn.test/a.png')
    expect(convertImgUrl('http://cdn.test/a.png')).toBe('http://cdn.test/a.png')
  })

  it('相对地址拼上服务器地址', () => {
    // 返回根相对路径, 由 dev proxy / nginx 转发, 不拼 VITE_SERVER_URL:
    // 拼上 localhost 后从别的机器访问页面时图片会裂
    expect(convertImgUrl('article/a.png')).toBe('/article/a.png')
  })
})

describe('thumbUrl', () => {
  // 相册 / 媒体库网格只有 140px 高, 本地图片走后端缩略图, 不下原图
  it('本地图片走缩略图接口', () => {
    expect(thumbUrl('public/uploaded/a.png')).toBe('/api/thumb?name=a.png&w=480')
    expect(thumbUrl('/public/uploaded/a b.png', 960)).toBe('/api/thumb?name=a%20b.png&w=960')
  })

  it('外链和非上传路径保持原样', () => {
    expect(thumbUrl('https://cdn.test/a.png')).toBe('https://cdn.test/a.png')
    expect(thumbUrl('article/a.png')).toBe('/article/a.png')
    expect(thumbUrl('')).toBe(IMG_PLACEHOLDER)
  })
})

describe('avatarUrl', () => {
  // GIF 头像用缩略图会只剩第一帧, 保留原图
  it('gif 保留原图, 其它本地头像走缩略图', () => {
    expect(avatarUrl('public/uploaded/avatar.gif')).toBe('/public/uploaded/avatar.gif')
    expect(avatarUrl('public/uploaded/avatar.png')).toBe('/api/thumb?name=avatar.png&w=160')
  })
})

describe('formatDate', () => {
  it('默认格式为 YYYY-MM-DD', () => {
    expect(formatDate('2024-03-05T10:20:30Z')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('支持自定义格式', () => {
    expect(formatDate('2024-03-05 10:20:30', 'YYYY/MM/DD HH:mm:ss')).toBe('2024/03/05 10:20:30')
  })

  // 接口里的可空时间是 null (从没登录过的 last_login_time), dayjs(null) 会得到 Invalid Date
  it('空值返回空串, 不显示 Invalid Date', () => {
    expect(formatDate(null)).toBe('')
    expect(formatDate(undefined)).toBe('')
    expect(formatDate('')).toBe('')
  })
})

describe('parseJson', () => {
  it('正常 JSON 正常解析', () => {
    expect(parseJson('{"a":1}')).toEqual({ a: 1 })
    expect(parseJson('[1,2]')).toEqual([1, 2])
  })

  it('空串和非字符串返回 fallback', () => {
    // 操作日志里 DELETE /menu/:id 这类请求的 request_param 就是空串
    expect(parseJson('')).toBeNull()
    expect(parseJson('   ')).toBeNull()
    expect(parseJson(undefined)).toBeNull()
    expect(parseJson(null, 'x')).toBe('x')
  })

  it('非法 JSON 不抛异常', () => {
    // 上传接口被网关拦截时返回的是 HTML
    expect(parseJson('<html>413</html>')).toBeNull()
    expect(parseJson('{a:1}', {})).toEqual({})
  })
})

describe('formatJson', () => {
  it('格式化合法 JSON', () => {
    expect(formatJson('{"a":1}')).toBe('{\n  "a": 1\n}')
  })

  it('无法解析时原样返回, 不抛异常', () => {
    expect(formatJson('')).toBe('')
    expect(formatJson(undefined)).toBe('')
    expect(formatJson('not json')).toBe('not json')
  })
})

// uno.config.js 里声明了五组语义色都指向 CSS 变量, 但原来只有 --primary-color 有值,
// 实测 --info-color / --success-color / --warning-color 全是空的,
// 于是 text-info、bg-success 这类类名静默失效
describe('setupThemeVars', () => {
  it('写出 --primary-rgb 三元组, 非颜色字段 (圆角) 不写', () => {
    const el = document.createElement('div')
    setupThemeVars(el, { primaryColor: '#316C72', borderRadius: '8px', cardColor: '#ffffff' })

    expect(el.style.getPropertyValue('--primary-rgb')).toBe('49 108 114')
    expect(el.style.getPropertyValue('--card-color')).toBe('#ffffff')
    expect(el.style.getPropertyValue('--border-radius')).toBe('')
  })

  it('把 naiveThemeOverrides.common 写成 CSS 变量', () => {
    const el = document.createElement('div')
    setupThemeVars(el)

    expect(el.style.getPropertyValue('--primary-color')).toBe('#316C72FF')
    expect(el.style.getPropertyValue('--info-color')).toBe('#2080F0FF')
    expect(el.style.getPropertyValue('--success-color')).toBe('#18A058FF')
    expect(el.style.getPropertyValue('--warning-color')).toBe('#F0A020FF')
    expect(el.style.getPropertyValue('--error-color')).toBe('#D03050FF')
  })

  it('驼峰转短横线, naive 的 Suppl 映射成 uno 用的 active', () => {
    const el = document.createElement('div')
    setupThemeVars(el)

    expect(el.style.getPropertyValue('--primary-color-hover')).toBe('#316C72E3')
    expect(el.style.getPropertyValue('--primary-color-pressed')).toBe('#2B4C59FF')
    // uno.config.js 里叫 primary_active, naive 里对应的是 primaryColorSuppl
    expect(el.style.getPropertyValue('--primary-color-active')).toBe('#316C72E3')
    expect(el.style.getPropertyValue('--primary-color-suppl')).toBe('')
  })
})
