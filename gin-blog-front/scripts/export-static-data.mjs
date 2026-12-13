/*
导出静态站数据: 把展示用的内容整份拉下来, 写成 sources/static.js 读取的 JSON。

用法:
  node scripts/export-static-data.mjs --mock --out dist/data
  node scripts/export-static-data.mjs --api https://example.com/api --out dist/data

--mock 用前端内置的演示数据, 不需要后端; --api 从已部署的后端拉公开内容。
一般在 vite build --mode static 之后执行, 输出到产物目录的 data/ 下。
*/
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'

import { buildSnapshot } from '../src/data/static/snapshot.js'

function parseArgs(argv) {
  const args = { out: 'dist/data', api: '', mock: false }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mock') {
      args.mock = true
    }
    else if (argv[i] === '--api') {
      args.api = argv[++i] ?? ''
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
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
