import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { buildContentSnapshot, parseFrontMatter } from './markdown'
import { FILES } from './snapshot'

const PROJECT = resolve(__dirname, '../../..')

function post(name, front, body = '正文') {
  return { name, text: `---\n${front}\n---\n\n${body}` }
}

describe('markdown 文件头', () => {
  it('解析常见写法: 行内数组、引号、数字、布尔值', () => {
    const { data, body } = parseFrontMatter(`---
title: "带引号的标题"
date: 2026-01-02 10:00:00
tags: [Go, SQL]
series_order: 2
draft: false
---

正文开始
`)
    expect(data).toMatchObject({
      title: '带引号的标题',
      date: '2026-01-02 10:00:00',
      tags: ['Go', 'SQL'],
      series_order: 2,
      draft: false,
    })
    expect(body.trim()).toBe('正文开始')
  })

  it('解析块状列表', () => {
    const { data } = parseFrontMatter(`---
tags:
  - Go
  - SQL
category: 后端
---
正文`)
    expect(data.tags).toEqual(['Go', 'SQL'])
    expect(data.category).toBe('后端')
  })

  // 不是每篇都会写文件头, 没有就整篇当正文
  it('没有文件头时整篇都是正文', () => {
    const { data, body } = parseFrontMatter('# 标题\n\n正文')
    expect(data).toEqual({})
    expect(body).toBe('# 标题\n\n正文')
  })
})

describe('markdown 内容生成静态快照', () => {
  const input = {
    config: { website_name: '我的博客', website_author: '我', website_record: '备案号' },
    about: '## 关于我\n\n内容',
    links: [{ name: 'Vue', address: 'https://cn.vuejs.org', intro: '框架' }],
    seriesMeta: { 'Go 进阶': { cover: 'images/go.webp' } },
    talks: [{ text: '第一条说说' }, { text: '---\ndate: 2026-01-05\n---\n第二条说说' }],
    posts: [
      post('posts/new.md', 'title: 新文章\ndate: 2026-01-06\ncategory: 前端\ntags: [Vue]', '## 正文\n\n```js\nconsole.log(1)\n```'),
      post('posts/old.md', 'title: 老文章\ndate: 2024-01-02\ncategory: 后端\ntags: [Go, Gin]\nseries: Go 进阶\nseries_order: 1\ncover: images/old.webp\ndesc: 手动摘要'),
      post('posts/draft.md', 'title: 草稿\ndate: 2026-01-01\ndraft: true'),
    ],
    now: '2026-02-01T00:00:00.000Z',
  }

  it('草稿不导出, id 按发布时间从小到大编号', () => {
    const { files } = buildContentSnapshot(input)
    const articles = files[FILES.articles]
    // 列表按时间倒序, 老文章 id 更小
    expect(articles.map(e => e.title)).toEqual(['新文章', '老文章'])
    expect(articles.find(e => e.title === '老文章').id).toBe(1)
    expect(articles.find(e => e.title === '新文章').id).toBe(2)
    expect(articles.some(e => e.title === '草稿')).toBe(false)
  })

  it('文件头写了 id 就固定用这个 id, 后面的文章自动跳过', () => {
    const { files } = buildContentSnapshot({
      ...input,
      posts: [
        post('posts/old.md', 'title: 老文章\ndate: 2024-01-02\nid: 1'),
        post('posts/new.md', 'title: 新文章\ndate: 2026-01-06\nid: 7'),
        post('posts/mid.md', 'title: 中间的文章\ndate: 2025-01-01'),
      ],
    })
    const byTitle = Object.fromEntries(files[FILES.articles].map(e => [e.title, e.id]))
    expect(byTitle).toEqual({ 老文章: 1, 中间的文章: 2, 新文章: 7 })
  })

  it('分类 / 标签按名字排序编号并统计篇数, 专栏按序号排', () => {
    const { files } = buildContentSnapshot(input)
    const site = files[FILES.site]
    expect(site.categories).toEqual([
      expect.objectContaining({ id: 1, name: '前端', article_count: 1 }),
      expect.objectContaining({ id: 2, name: '后端', article_count: 1 }),
    ])
    expect(site.tags.map(e => e.name)).toEqual(['Gin', 'Go', 'Vue'])
    expect(site.tags.find(e => e.name === 'Go').article_count).toBe(1)
    expect(site.series).toEqual([{ name: 'Go 进阶', count: 1, cover: 'images/go.webp' }])
    expect(files[FILES.series]['Go 进阶'].articles.map(e => e.title)).toEqual(['老文章'])
  })

  it('详情带上一篇 / 下一篇和专栏目录, 阅读量是 0', () => {
    const { files } = buildContentSnapshot(input)
    const detail = files[FILES.article(2)]
    expect(detail.title).toBe('新文章')
    // 列表按时间倒序: 上一篇是更早的文章, 下一篇是更新的文章
    expect(detail.last_article.title).toBe('老文章')
    expect(detail.next_article.title).toBe('')
    expect(detail.view_count).toBe(0)
    expect(detail.comment_count).toBe(0)
    expect(detail.is_favorite).toBe(false)
    expect(detail.recommend_articles.map(e => e.title)).toEqual(['老文章'])
  })

  it('摘要不写就取正文前 80 个字, 搜索索引是纯文本', () => {
    const { files } = buildContentSnapshot(input)
    const articles = files[FILES.articles]
    expect(articles.find(e => e.title === '老文章').desc).toBe('手动摘要')
    expect(articles.find(e => e.title === '新文章').desc).toBe('正文')
    const search = files[FILES.search].find(e => e.title === '新文章')
    expect(search.content).toBe('正文')
    expect(search.content).not.toContain('console')
    expect(search.category).toEqual({ id: 1, name: '前端' })
  })

  it('站点信息 / 关于页 / 友链 / 说说都按前台要的结构生成', () => {
    const { files } = buildContentSnapshot(input)
    const site = files[FILES.site]
    expect(site.home.blog_config).toMatchObject({
      website_name: '我的博客',
      website_author: '我',
      website_record: '备案号',
    })
    expect(site.home.article_count).toBe(2)
    expect(site.about).toBe('## 关于我\n\n内容')
    expect(site.links).toEqual([{ id: 1, name: 'Vue', avatar: '', address: 'https://cn.vuejs.org', intro: '框架' }])
    expect(files[FILES.talks].map(e => e.content)).toEqual(['第一条说说', '第二条说说'])
    expect(files[FILES.talks][1].created_at).toContain('2026-01-05')
    // 没有阅读量, 热门按发布时间取前几篇
    expect(files[FILES.hot]).toHaveLength(2)
  })

  it('没有写 date 时用文件修改时间并给出提示', () => {
    const mtime = Date.UTC(2025, 5, 1)
    const { files, issues } = buildContentSnapshot({
      posts: [{ name: 'posts/no-date.md', text: '只写了标题', mtime }],
    })
    expect(files[FILES.articles][0].created_at).toBe(new Date(mtime).toISOString())
    expect(issues[0]).toContain('没有写 date')
  })
})

// 端到端: 直接读仓库里的示例内容目录导出一次, 产物要能直接部署
describe('导出示例内容目录', () => {
  it('生成文章、详情、订阅与每条路由的 index.html', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gvb-content-'))
    const out = join(dir, 'data')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'index.html'), '<div id="app"></div>')

    execFileSync(process.execPath, [
      'scripts/export-static-data.mjs',
      '--content',
      '../content',
      '--out',
      out,
      '--site-url',
      'https://example.com/blog/',
    ], { cwd: PROJECT, stdio: 'pipe' })

    const articles = JSON.parse(readFileSync(join(out, 'articles.json'), 'utf-8'))
    expect(articles.length).toBeGreaterThanOrEqual(3)
    expect(articles[0]).toHaveProperty('title')
    // 详情和路由壳都按数据里的 id 生成
    for (const article of articles) {
      expect(readFileSync(join(dir, `article/${article.id}/index.html`), 'utf-8')).toBe('<div id="app"></div>')
    }
    expect(readFileSync(join(out, 'site.json'), 'utf-8')).toContain('我的博客')
    expect(readFileSync(join(dir, 'rss.xml'), 'utf-8')).toContain('<link>https://example.com/blog/article/')
  }, 60000)
})
