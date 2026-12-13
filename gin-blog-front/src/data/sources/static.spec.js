import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { mockAdapter } from '@/mock'

import { assertContentSource } from '../content'
import { buildSnapshot } from '../static/snapshot'
import remote from './remote'
import { clearStaticCache, createStaticSource } from './static'

const BASE = '/blog/data/'

// 演示数据就是一个「像后端一样回答」的数据源: 先从它导出快照, 再用静态源回答同样的问题
function mockGet(path, params = {}) {
  return mockAdapter({ method: 'get', baseURL: '', url: path, params }).then(resp => resp.data)
}

let files
let requested
function staticSource() {
  return createStaticSource(BASE, async (url) => {
    requested.push(url)
    const name = url.slice(BASE.length)
    return name in files
      ? { ok: true, json: async () => structuredClone(files[name]) }
      : { ok: false, status: 404 }
  })
}

beforeAll(async () => {
  files = await buildSnapshot(async (path, params) => (await mockGet(path, params)).data)
})

beforeEach(() => {
  clearStaticCache()
  requested = []
})

// 同一个接口、同一组参数, 静态源要和后端给出一样的数据, 页面才能原样复用
const cases = [
  ['about', [], '/front/about'],
  ['getPageList', [], '/front/page'],
  ['getCategorys', [], '/front/category/list'],
  ['getTags', [], '/front/tag/list'],
  ['getSeriesList', [], '/front/series/list'],
  ['getLinks', [], '/front/link/list'],
  ['getAlbumCollections', [], '/front/album/collections'],
  ['getArticles', [{ page_num: 1, page_size: 5 }], '/front/article/list'],
  ['getArticles', [{ page_num: 2, page_size: 5 }], '/front/article/list'],
  ['getArticles', [{ page_num: 1, page_size: 10, category_id: 1 }], '/front/article/list'],
  ['getArticles', [{ page_num: 1, page_size: 10, tag_id: 2 }], '/front/article/list'],
  ['getArchives', [{ page_num: 1, page_size: 10 }], '/front/article/archive'],
  ['getArchiveYears', [{ page_size: 5 }], '/front/article/archive/years'],
  ['getTalks', [{ page_num: 1, page_size: 3 }], '/front/talk/list'],
  ['getAlbum', [{ page_num: 1, page_size: 4 }], '/front/album'],
  ['getAlbum', [{ page_num: 1, page_size: 20, collection_id: 1 }], '/front/album'],
]

describe('静态内容源', () => {
  it('实现了内容契约的全部方法', () => {
    expect(() => assertContentSource('static', staticSource())).not.toThrow()
    expect(Object.keys(staticSource()).sort()).toEqual(Object.keys(remote).sort())
  })

  it.each(cases)('%s(%j) 与后端返回一致', async (method, args, path) => {
    const expected = await mockGet(path, args[0])
    const actual = await staticSource()[method](...args)
    expect(actual.code).toBe(0)
    expect(actual.data).toEqual(expected.data)
  })

  // 阅读数是导出时的快照, 后端之后还会涨, 只比排行和其他字段
  it('热门文章与后端一致', async () => {
    const omit = list => list.map(({ view_count, ...rest }) => rest)
    const expected = await mockGet('/front/article/hot', { limit: 5 })
    expect(omit((await staticSource().getHotArticles({ limit: 5 })).data)).toEqual(omit(expected.data))
    expect((await staticSource().getHotArticles({ limit: 99 })).data).toHaveLength(Math.min(20, files['hot.json'].length))
  })

  // 静态索引的正文是纯文本 (去掉了代码块、图片和 Markdown 记号), 结果里的正文和后端不逐字相同;
  // 命中哪些文章、顺序、标题和分类 (只留 id 与名称) 要和后端一致
  it.each([
    ['searchArticles', { keyword: 'Vue' }, '/front/article/search'],
    ['searchArticlesPage', { keyword: 'Go', page_num: 1, page_size: 2 }, '/front/article/search/page'],
  ])('%s(%j) 与后端返回一致', async (method, params, path) => {
    const pick = list => list.map(({ content, ...e }) => ({ ...e, category: e.category && { id: e.category.id, name: e.category.name } }))
    const expected = (await mockGet(path, params)).data
    const actual = (await staticSource()[method](params)).data
    if (Array.isArray(expected)) {
      expect(expected.length).toBeGreaterThan(0)
      expect(pick(actual)).toEqual(pick(expected))
    }
    else {
      expect(expected.total).toBeGreaterThan(0)
      expect({ ...actual, page_data: pick(actual.page_data) }).toEqual({ ...expected, page_data: pick(expected.page_data) })
    }
  })

  it('搜索结果的正文是纯文本, 命中处高亮', async () => {
    const results = (await staticSource().searchArticles({ keyword: 'Vue' })).data
    for (const item of results) {
      expect(item.content).not.toMatch(/```|!\[|^#{1,6}\s/m)
    }
    expect(results.some(e => e.content.includes('<mark>Vue</mark>'))).toBe(true)
  })

  it('空关键字不返回结果', async () => {
    expect((await staticSource().searchArticles({ keyword: '  ' })).data).toEqual([])
    expect((await staticSource().searchArticlesPage({ keyword: '' })).data.total).toBe(0)
  })

  it('专栏详情与后端一致, 不存在的专栏返回空目录', async () => {
    const name = files['site.json'].series[0].name
    expect((await staticSource().getSeriesPage(name)).data).toEqual((await mockGet('/front/series', { name })).data)
    expect((await staticSource().getSeriesPage('没有这个专栏')).data).toEqual({ name: '没有这个专栏', articles: [] })
  })

  it('文章详情与后端一致 (阅读数是导出时的快照), 静态站不带收藏状态', async () => {
    const id = files['articles.json'][0].id
    const actual = (await staticSource().getArticleDetail(id)).data
    const expected = (await mockGet(`/front/article/${id}`)).data
    const omit = ({ view_count, is_favorite, ...rest }) => rest
    expect(omit(actual)).toEqual(omit(expected))
    expect(actual.is_favorite).toBe(false)
    // 详情按需单独读一个文件, 不是把全部正文塞进首屏
    expect(requested).toEqual([`${BASE}article/${id}.json`])
  })

  it('不存在的文章 / 说说走失败分支, 页面能显示「不存在」', async () => {
    // 6002 和后端一致, 详情页靠它区分「不存在」和「网络错误」
    await expect(staticSource().getArticleDetail(99999)).rejects.toMatchObject({ code: 6002, message: '文章不存在' })
    await expect(staticSource().getTalk(99999)).rejects.toMatchObject({ code: 6002, message: '说说不存在' })
  })

  it('说说详情从列表里取', async () => {
    const talk = files['talks.json'][0]
    expect((await staticSource().getTalk(talk.id)).data).toEqual(talk)
  })

  it('随便逛逛返回一篇真实存在的文章', async () => {
    const { data } = await staticSource().getRandomArticle()
    expect(files['articles.json'].map(e => e.id)).toContain(data.id)
  })

  it('静态站没有评论数据, 返回空列表而不是报错', async () => {
    const { data } = await staticSource().getComments({ type: 1, topic_id: 1, page_num: 1, page_size: 10 })
    expect(data).toMatchObject({ total: 0, page_data: [] })
    expect((await staticSource().getCommentReplies(1)).data).toEqual([])
  })

  // 同一个文件多个组件同时要, 只下载一次
  it('同一个文件只请求一次', async () => {
    const source = staticSource()
    await Promise.all([source.getTags(), source.getCategorys(), source.about()])
    expect(requested).toEqual([`${BASE}site.json`])
  })

  // 网络抖动导致的失败不能被缓存住, 否则这次会话里永远读不到
  it('读取失败不缓存, 下次重新请求', async () => {
    let fail = true
    const source = createStaticSource(BASE, async (url) => {
      requested.push(url)
      if (fail) {
        throw new Error('offline')
      }
      return { ok: true, json: async () => files['talks.json'] }
    })
    await expect(source.getTalks()).rejects.toThrow('offline')
    fail = false
    expect((await source.getTalks()).data.total).toBe(files['talks.json'].length)
    expect(requested).toHaveLength(2)
  })

  // 静态服务器缺文件时可能回 index.html (200), json() 会抛错, 也要按不存在处理
  it('缺失的详情文件被回退成 HTML 时按文章不存在处理', async () => {
    const html = async () => {
      throw new SyntaxError('Unexpected token <')
    }
    const source = createStaticSource(BASE, async () => ({ ok: true, json: html }))
    await expect(source.getArticleDetail(1)).rejects.toMatchObject({ message: '文章不存在' })
  })
})
