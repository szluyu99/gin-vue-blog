import { archiveYears, paginate, searchIndex } from '../query'
import { FILES } from '../static/snapshot'

/*
静态站的内容源: 读构建时导出的 JSON (scripts/export-static-data.mjs),
在浏览器里按后端的查询语义做筛选和分页, 返回和后端一样的 { code, data }。
评论在静态站没有数据, 返回空列表, 页面照常渲染。
*/

export const RESOURCE_NOT_EXIST = 6002

const cache = new Map()

/**
 * @param {string} base 数据目录地址, 以 / 结尾
 * @param {typeof fetch} fetchImpl
 */
export function createStaticSource(base, fetchImpl = (...args) => fetch(...args)) {
  function load(file) {
    if (!cache.has(base + file)) {
      const task = fetchImpl(base + file)
        .then((resp) => {
          if (!resp.ok) {
            throw new Error(`${resp.status}`)
          }
          // SPA 回退的静态服务器会把缺失文件回成 index.html, json() 会抛错, 一样按缺失处理
          return resp.json()
        })
        .catch((err) => {
          cache.delete(base + file)
          throw err
        })
      cache.set(base + file, task)
    }
    return cache.get(base + file)
  }

  const ok = data => ({ code: 0, message: 'OK', data })
  // 与 http 拦截器一致: 业务失败 reject 一个 { code, message };
  // 6002 是后端的「资源不存在」, 详情页据此跳 404, 而不是提示网络错误
  const fail = message => Promise.reject(Object.assign(new Error(message), { code: RESOURCE_NOT_EXIST, data: null }))

  const site = async key => ok((await load(FILES.site))[key])

  return {
    about: () => site('about'),
    getPageList: () => site('pages'),
    getHomeData: () => site('home'),
    getCategorys: () => site('categories'),
    getTags: () => site('tags'),
    getSeriesList: () => site('series'),
    getMessages: () => site('messages'),
    getLinks: () => site('links'),
    getAlbumCollections: () => site('albumCollections'),

    async getArticles(params = {}) {
      let list = await load(FILES.articles)
      const categoryId = Number(params.category_id) || 0
      const tagId = Number(params.tag_id) || 0
      if (categoryId) {
        list = list.filter(e => e.category?.id === categoryId)
      }
      if (tagId) {
        list = list.filter(e => (e.tags ?? []).some(t => t.id === tagId))
      }
      return ok(paginate(list, params))
    },
    async getRandomArticle() {
      const list = await load(FILES.articles)
      return ok(list.length ? { id: list[Math.floor(Math.random() * list.length)].id } : null)
    },
    async getArticleDetail(id) {
      try {
        return ok(await load(FILES.article(Number(id))))
      }
      catch {
        return fail('文章不存在')
      }
    },
    getArchives: async (params = {}) => ok(paginate(await load(FILES.archive), params)),
    getArchiveYears: async (params = {}) => ok(archiveYears(await load(FILES.archive), params.page_size)),
    async getHotArticles(params = {}) {
      const limit = Math.min(Number(params.limit) || 5, 20)
      return ok((await load(FILES.hot)).slice(0, limit))
    },
    searchArticles: async (params = {}) => ok(searchIndex(await load(FILES.search), params.keyword)),
    searchArticlesPage: async (params = {}) => ok(paginate(searchIndex(await load(FILES.search), params.keyword), params)),

    async getSeriesPage(name) {
      const key = String(name ?? '').trim()
      return ok((await load(FILES.series))[key] ?? { name: key, articles: [] })
    },
    getTalks: async (params = {}) => ok(paginate(await load(FILES.talks), params)),
    async getTalk(id) {
      const talk = (await load(FILES.talks)).find(e => e.id === Number(id))
      return talk ? ok(talk) : fail('说说不存在')
    },
    async getAlbum(params = {}) {
      const collectionId = Number(params.collection_id) || 0
      const list = await load(FILES.album)
      return ok(paginate(collectionId ? list.filter(p => p.collection_id === collectionId) : list, params))
    },

    getComments: async (params = {}) => ok(paginate([], params)),
    getCommentReplies: async () => ok([]),
    locateComment: async () => ok(null),
  }
}

/** 测试之间清掉已读取的文件 */
export function clearStaticCache() {
  cache.clear()
}
