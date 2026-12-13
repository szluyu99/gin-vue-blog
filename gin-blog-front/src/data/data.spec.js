import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import api from '@/api'

import { resolveCapabilities } from './capabilities'
import { assertContentSource, CONTENT_METHODS, INTERACTION_METHODS } from './content'
import { offlineInteractions } from './index'
import interactions from './interactions'
import remote from './sources/remote'

const SRC = resolve(__dirname, '..')

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return sourceFiles(path)
    }
    return /\.(?:js|vue)$/.test(name) && !name.endsWith('.spec.js') ? [path] : []
  })
}

describe('数据源契约', () => {
  it('动态内容源实现了契约里的全部方法', () => {
    expect(() => assertContentSource('remote', remote)).not.toThrow()
  })

  // 静态站要按契约补实现: 漏一个方法要在启动时就报出来, 而不是某个页面空白
  it('缺方法或多出契约外的方法都会报错', () => {
    const { getTags, ...missing } = remote
    expect(() => assertContentSource('static', missing)).toThrow('getTags')
    expect(() => assertContentSource('static', { ...remote, saveComment: () => {} })).toThrow('saveComment')
  })

  // 内容和交互不能重叠: 一个接口要么能静态化, 要么必须有后端, 不能两边都有
  it('内容与交互接口互不重叠, 合起来就是 api 的全部接口', () => {
    const interactionNames = Object.keys(interactions)
    expect([...interactionNames].sort()).toEqual([...INTERACTION_METHODS].sort())
    expect(interactionNames.filter(name => CONTENT_METHODS.includes(name))).toEqual([])
    expect(Object.keys(api).sort()).toEqual([...CONTENT_METHODS, ...interactionNames].sort())
  })

  // 交互接口都要登录或会写数据, 不该混进可以静态化的内容源
  it('内容源只发 GET 请求', () => {
    const text = readFileSync(resolve(__dirname, 'sources/remote.js'), 'utf-8')
    expect(text).not.toMatch(/request\.(?:post|put|delete)\(/)
    expect(text).not.toContain('needToken')
  })

  // 页面只能经 @/api 取数据; 绕过去直接用 axios 实例, 换成静态源时那一处就漏了
  it('只有数据层直接使用 http 实例', () => {
    const offenders = sourceFiles(SRC)
      .map(path => relative(SRC, path))
      .filter(path => !path.startsWith('data/') && path !== 'main.js' && path !== 'utils/http.js')
      .filter(path => /utils\/http['"]/.test(readFileSync(join(SRC, path), 'utf-8')))
    expect(offenders).toEqual([])
  })
})

// 静态站: 交互一律拒绝 (页面按能力开关隐藏入口), 访客上报静默成功, 不在控制台刷错误
describe('静态站的交互接口', () => {
  it('访客上报直接成功, 其他交互拒绝', async () => {
    const offline = offlineInteractions()
    expect(Object.keys(offline).sort()).toEqual([...INTERACTION_METHODS].sort())
    await expect(offline.report()).resolves.toMatchObject({ code: 0 })
    await expect(offline.saveComment({ content: 'hi' })).rejects.toMatchObject({ code: 403 })
  })
})

describe('站点能力开关', () => {
  it('正常部署全部能力可用', () => {
    const caps = resolveCapabilities({})
    expect(caps.source).toBe('remote')
    expect(caps.feed).toBe(true)
    expect(caps.comment).toBe(true)
  })

  // 演示站托管在 GitHub Pages, 没有后端生成的 RSS
  it('mock 演示站没有 RSS', () => {
    const caps = resolveCapabilities({ VITE_USE_MOCK: 'true' })
    expect(caps.source).toBe('mock')
    expect(caps.feed).toBe(false)
  })

  // 业务代码不该再直接判断 VITE_USE_MOCK 决定显示什么, 统一问能力开关
  it('正常部署: 全站与范围订阅都有, 订阅在站点根, 阅读量实时', () => {
    expect(resolveCapabilities({ BASE_URL: '/blog/' })).toMatchObject({ feed: true, scopedFeed: true, feedUrl: '/rss.xml', liveStats: true })
  })

  // 静态站的 RSS 由导出脚本生成, 链接要绝对地址: 只有配了站点地址才有; 范围订阅只有后端能做
  it('静态站配置了站点地址才有全站订阅, 订阅跟着部署目录走, 没有范围订阅', () => {
    const base = { VITE_DATA_SOURCE: 'static', BASE_URL: '/blog/' }
    expect(resolveCapabilities(base)).toMatchObject({ feed: false, scopedFeed: false })
    expect(resolveCapabilities({ ...base, VITE_SITE_URL: 'https://example.com/blog/' }))
      .toMatchObject({ feed: true, scopedFeed: false, feedUrl: '/blog/rss.xml' })
  })

  // 快照里的阅读量不会再涨, 展示出来是假数字
  it('静态站不展示阅读量 / 访问量', () => {
    expect(resolveCapabilities({ VITE_DATA_SOURCE: 'static' }).liveStats).toBe(false)
    expect(resolveCapabilities({ VITE_USE_MOCK: 'true' }).liveStats).toBe(true)
  })

  it('演示站没有任何订阅', () => {
    expect(resolveCapabilities({ VITE_USE_MOCK: 'true', VITE_SITE_URL: 'https://x/' })).toMatchObject({ feed: false, scopedFeed: false })
  })

  // 静态站没有后端: 评论、点赞、登录、通知、RSS 都要关掉
  it('静态站关闭所有依赖后端的能力', () => {
    const caps = resolveCapabilities({ VITE_DATA_SOURCE: 'static', VITE_USE_MOCK: 'true' })
    expect(caps).toMatchObject({ source: 'static', backend: false, auth: false, comment: false, reaction: false, notification: false, feed: false })
  })

  it('页面和组件不直接读 VITE_USE_MOCK', () => {
    const allowed = ['data/capabilities.js', 'utils/http.js', 'utils/error-report.js', 'mock/index.js']
    const offenders = sourceFiles(SRC)
      .map(path => relative(SRC, path))
      .filter(path => !allowed.includes(path))
      .filter(path => readFileSync(join(SRC, path), 'utf-8').includes('VITE_USE_MOCK'))
    expect(offenders).toEqual([])
  })
})

// 演示站和静态站的查询语义 (分页 / 筛选 / 归档年份 / 搜索) 只该有一份实现,
// 各写一份的话两边迟早对不上, 演示站也就不能用来对照静态站
describe('查询逻辑共用', () => {
  it('演示数据与静态源都用 query.js, 不自己再写一份', () => {
    const mock = readFileSync(resolve(__dirname, '../mock/index.js'), 'utf-8')
    const statics = readFileSync(resolve(__dirname, 'sources/static.js'), 'utf-8')
    for (const src of [mock, statics]) {
      expect(src).toMatch(/from '\.\.\/query'|from '\.\.\/data\/query\.js'/)
      expect(src).not.toMatch(/function (?:paginate|highlight)\b/)
    }
  })
})
