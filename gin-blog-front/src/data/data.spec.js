import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import api from '@/api'

import { resolveCapabilities } from './capabilities'
import { assertContentSource, CONTENT_METHODS } from './content'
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
  it('页面和组件不直接读 VITE_USE_MOCK', () => {
    const allowed = ['data/capabilities.js', 'utils/http.js', 'utils/error-report.js', 'mock/index.js']
    const offenders = sourceFiles(SRC)
      .map(path => relative(SRC, path))
      .filter(path => !allowed.includes(path))
      .filter(path => readFileSync(join(SRC, path), 'utf-8').includes('VITE_USE_MOCK'))
    expect(offenders).toEqual([])
  })
})
