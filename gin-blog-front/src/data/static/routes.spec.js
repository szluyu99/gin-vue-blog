import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { routePaths } from './routes'

import { FILES } from './snapshot'

const PROJECT = resolve(__dirname, '../../..')

function snapshotFile() {
  return {
    [FILES.site]: {
      categories: [{ id: 1, article_count: 2 }, { id: 2, article_count: 0 }],
      tags: [{ id: 7, article_count: 1 }, { id: 8, article_count: 0 }],
    },
    [FILES.articles]: [{ id: 1 }, { id: 2 }],
    [FILES.talks]: [{ id: 3 }],
  }
}

describe('history 路由的静态产物', () => {
  it('固定页面 + 文章 + 有内容的分类 / 标签 + 说说', () => {
    const paths = routePaths(snapshotFile())
    expect(paths).toEqual(expect.arrayContaining([
      '/archives',
      '/categories',
      '/categories/1',
      '/tags/7',
      '/article/1',
      '/article/2',
      '/talk/3',
    ]))
    // 空分类 / 空标签的页面和访问不到的空列表一样, 不生成
    expect(paths).not.toContain('/categories/2')
    expect(paths).not.toContain('/tags/8')
    // 根路径由产物自带的 index.html 提供
    expect(paths).not.toContain('/')
    // 依赖后端的页面也给壳, 路由守卫会送回首页, 不会停在服务器的 404 页
    expect(paths).toContain('/user')
    expect(paths).toContain('/notifications')
  })

  // 端到端跑一次导出脚本: history 模式下每条路由都要有自己的 index.html,
  // 否则在静态托管上直接打开 /article/1 会是 404
  it('导出脚本为每条路由写出 index.html', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gvb-static-'))
    const out = join(dir, 'data')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id="app"></div>')

    execFileSync(process.execPath, [
      'scripts/export-static-data.mjs',
      '--mock',
      '--out',
      out,
      '--routes',
      'history',
      '--site-url',
      'https://example.com/blog/',
    ], { cwd: PROJECT, stdio: 'pipe' })

    const shell = readFileSync(join(dir, 'index.html'), 'utf-8')
    expect(readFileSync(join(dir, 'article/1/index.html'), 'utf-8')).toBe(shell)
    expect(existsSync(join(dir, 'archives/index.html'))).toBe(true)
    // RSS / 站点地图的链接走真实路径, 不是 #/
    expect(readFileSync(join(dir, 'rss.xml'), 'utf-8')).toContain('<link>https://example.com/blog/article/')
    expect(readFileSync(join(dir, 'sitemap.xml'), 'utf-8')).toContain('<loc>https://example.com/blog/article/1</loc>')
    expect(readFileSync(join(dir, 'sitemap.xml'), 'utf-8')).not.toContain('#/')
  }, 60000)
})
