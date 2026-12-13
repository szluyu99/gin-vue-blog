/*
导出静态站数据: 把展示用的内容整份拉下来, 写成 sources/static.js 读取的 JSON。

用法:
  node scripts/export-static-data.mjs --mock --out dist/data
  node scripts/export-static-data.mjs --api https://example.com/api --out dist/data
  node scripts/export-static-data.mjs --mock --out dist/data --site-url https://example.com/blog/ --routes history

--mock 用前端内置的演示数据, 不需要后端; --api 从已部署的后端拉公开内容。
一般在 vite build --mode static 之后执行, 输出到产物目录的 data/ 下。

--site-url 是站点的完整地址, 不传时读 .env.static (或环境变量) 里的 VITE_SITE_URL,
和页面构建用同一个配置。有站点地址才生成 rss.xml / sitemap.xml / robots.txt
(放在 data/ 的上一级, 即站点根目录): RSS 里的链接必须是绝对地址。
*/
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'

import { loadEnv } from 'vite'

import { buildFeeds } from '../src/data/static/feed.js'
import { routePaths } from '../src/data/static/routes.js'
import { buildSnapshot } from '../src/data/static/snapshot.js'

function parseArgs(argv) {
  const args = { out: 'dist/data', api: '', mock: false, siteUrl: '', routes: '' }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mock') {
      args.mock = true
    }
    else if (argv[i] === '--api') {
      args.api = argv[++i] ?? ''
    }
    else if (argv[i] === '--site-url') {
      args.siteUrl = argv[++i] ?? ''
    }
    else if (argv[i] === '--routes') {
      args.routes = argv[++i] ?? ''
    }
    else if (argv[i] === '--out') {
      args.out = argv[++i] ?? args.out
    }
  }
  return args
}

async function mockFetcher() {
  const { mockAdapter } = await import('../src/mock/index.js')
  return async (path, params = {}) => {
    const resp = await mockAdapter({ method: 'get', baseURL: '', url: path, params })
    if (resp.data.code !== 0) {
      throw new Error(`${path}: ${resp.data.message}`)
    }
    return resp.data.data
  }
}

function apiFetcher(base) {
  const root = base.replace(/\/+$/, '')
  return async (path, params = {}) => {
    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
    const url = `${root}${path}${query.size ? `?${query}` : ''}`
    const resp = await fetch(url)
    if (!resp.ok) {
      throw new Error(`${url}: HTTP ${resp.status}`)
    }
    const body = await resp.json()
    if (body.code !== 0) {
      throw new Error(`${url}: ${body.message}`)
    }
    return body.data
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.mock && !args.api) {
    console.error('需要指定数据来源: --mock 或 --api <后端地址>')
    process.exit(1)
  }
  const fetcher = args.mock ? await mockFetcher() : apiFetcher(args.api)
  const files = await buildSnapshot(fetcher)

  const out = resolve(args.out)
  await rm(out, { recursive: true, force: true })
  for (const [name, data] of Object.entries(files)) {
    const path = join(out, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, JSON.stringify(data))
  }
  // 命令行脚本, 输出就是给人看的
  // eslint-disable-next-line no-console
  console.log(`已导出 ${Object.keys(files).length} 个文件到 ${out}`)

  const env = loadEnv('static', process.cwd(), 'VITE_')
  // history 路由 (静态站默认) 要为每条路由生成 index.html, 否则刷新 / 直达会 404
  const routes = args.routes || (env.VITE_USE_HASH_ROUTER === 'true' ? 'hash' : 'history')
  const root = dirname(out)
  if (routes === 'history') {
    const index = await readFile(join(root, 'index.html'), 'utf-8')
    const paths = routePaths(files)
    for (const path of paths) {
      await mkdir(join(root, path), { recursive: true })
      await writeFile(join(root, path, 'index.html'), index)
    }
    // eslint-disable-next-line no-console
    console.log(`已为 ${paths.length} 条路由生成 index.html (history 路由)`)
  }

  const siteUrl = args.siteUrl || env.VITE_SITE_URL
  if (!siteUrl) {
    console.warn('没有配置站点地址 (--site-url 或 VITE_SITE_URL), 跳过 rss.xml / sitemap.xml / robots.txt')
    return
  }
  for (const [name, text] of Object.entries(buildFeeds(files, siteUrl, { routes }))) {
    await writeFile(join(root, name), text)
  }
  // eslint-disable-next-line no-console
  console.log(`已生成 rss.xml / sitemap.xml / robots.txt 到 ${root}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
