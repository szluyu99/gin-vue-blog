/*
静态站数据快照: 从任意一个「像后端一样回答」的数据源把展示数据整份拉下来,
整理成若干 JSON 文件, 由 sources/static.js 在浏览器里读取。

数据源抽象成 fetcher(path, params) => data, 可以是:
- 真实后端 (scripts/export-static-data.mjs --api https://example.com/api)
- 前端 mock 数据 (--mock, 演示站和测试用)

这里只能用相对路径 import, 不能用 @/ 别名和 import.meta.env: 构建脚本直接用 Node 跑。
*/

import { toPlainText } from '../query.js'

const PAGE_SIZE = 50

/** 文件名: 详情页一篇一个文件, 首屏只拉列表 */
export const FILES = Object.freeze({
  site: 'site.json',
  articles: 'articles.json',
  archive: 'archive.json',
  hot: 'hot.json',
  search: 'search.json',
  series: 'series.json',
  talks: 'talks.json',
  album: 'album.json',
  article: id => `article/${id}.json`,
})

/**
 * 把分页接口翻到底
 * @param {(path: string, params?: object) => Promise<any>} fetcher
 */
async function fetchAll(fetcher, path, params = {}) {
  const all = []
  for (let page = 1; ; page++) {
    const data = await fetcher(path, { ...params, page_num: page, page_size: PAGE_SIZE })
    const rows = data?.page_data ?? []
    all.push(...rows)
    // 后端可能把 page_size 夹到更小的上限, 以 total 和空页为准, 不按自己请求的条数判断
    if (!rows.length || all.length >= (data?.total ?? 0)) {
      return all
    }
  }
}

/**
 * @param {(path: string, params?: object) => Promise<any>} fetcher 返回接口的 data 字段, 失败时抛错
 * @returns {Promise<Record<string, any>>} 文件名 -> 内容
 */
export async function buildSnapshot(fetcher) {
  const [about, pages, home, categories, tags, seriesList, messages, links, albumCollections] = await Promise.all([
    fetcher('/front/about'),
    fetcher('/front/page'),
    fetcher('/front/home'),
    fetcher('/front/category/list'),
    fetcher('/front/tag/list'),
    fetcher('/front/series/list'),
    fetcher('/front/message/list'),
    fetcher('/front/link/list'),
    fetcher('/front/album/collections'),
  ])

  const [articles, archive, hot, talks, album] = await Promise.all([
    fetchAll(fetcher, '/front/article/list'),
    fetchAll(fetcher, '/front/article/archive'),
    fetcher('/front/article/hot', { limit: 20 }),
    fetchAll(fetcher, '/front/talk/list'),
    fetchAll(fetcher, '/front/album'),
  ])

  const details = await Promise.all(articles.map(a => fetcher(`/front/article/${a.id}`)))
  const seriesPages = await Promise.all((seriesList ?? []).map(s => fetcher('/front/series', { name: s.name })))

  const files = {
    [FILES.site]: { about, pages, home, categories, tags, series: seriesList, messages, links, albumCollections },
    [FILES.articles]: articles,
    [FILES.archive]: archive,
    [FILES.hot]: hot,
    // 搜索在浏览器里做: 只留匹配和展示要用的字段, 正文转成纯文本 (代码块、图片地址搜不到也没法展示)
    [FILES.search]: details.map(d => ({
      id: d.id,
      title: d.title,
      content: toPlainText(d.content),
      created_at: d.created_at,
      // 搜索结果只展示分类名, 不带整个分类对象
      category: d.category ? { id: d.category.id, name: d.category.name } : null,
    })),
    [FILES.series]: Object.fromEntries(seriesPages.map(p => [p.name, p])),
    [FILES.talks]: talks,
    [FILES.album]: album,
  }
  for (const detail of details) {
    // 静态站没有登录用户, 不能把导出时的收藏状态写死进去
    files[FILES.article(detail.id)] = { ...detail, is_favorite: false }
  }
  return files
}
