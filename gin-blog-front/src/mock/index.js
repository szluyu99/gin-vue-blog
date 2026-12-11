// 无后端 Mock 适配器: 通过替换 axios 的 adapter 拦截所有请求
// 开启方式: .env.development 中设置 VITE_USE_MOCK = true
import {
  about,
  album,
  albumCollections,
  articles,
  blogConfig,
  categories,
  comments,
  commentUsers,
  currentUser,
  links,
  messages,
  notifications,
  pages,
  tags,
  talks,
} from './data.js'

const DELAY = 200 // 模拟网络延迟 (ms)

// 运行期可变状态, 刷新页面后重置
const state = {
  articles: articles.map(e => ({ ...e })),
  comments: comments.map(e => ({ ...e })),
  messages: messages.map(e => ({ ...e })),
  notifications: notifications.map(e => ({ ...e })),
  talks: talks.map(e => ({ ...e })),
  user: { ...currentUser },
}

function ok(data) {
  return { code: 0, message: 'OK', data }
}

function fail(message, code = 1) {
  return { code, message, data: null }
}

function findTags(ids = []) {
  return ids.map(id => tags.find(t => t.id === id)).filter(Boolean)
}

function findCategory(id) {
  const category = categories.find(c => c.id === id)
  return category ? { ...category, Articles: null } : null
}

// 列表项: 携带分类与标签
function toListItem(a) {
  const { tag_ids, like_count, view_count, ...rest } = a
  return { ...rest, tags: findTags(tag_ids), category: findCategory(a.category_id), user: null }
}

// 简要信息: 上一篇/下一篇/推荐/最新
function toBrief(a, withDate = false) {
  return a
    ? (withDate ? { id: a.id, img: a.img, title: a.title, created_at: a.created_at } : { id: a.id, img: a.img, title: a.title })
    : { id: 0, img: '', title: '' }
}

// 评论: 拼装成后端返回的结构 (user.info)
function toComment(c) {
  const replies = state.comments.filter(e => e.parent_id === c.id)
  return {
    id: c.id,
    created_at: c.created_at,
    content: c.content,
    like_count: c.like_count,
    user_id: c.user_id,
    reply_count: replies.length,
    reply_list: replies.slice(0, 5).map(toReply),
    user: { info: commentUsers[c.user_id] ?? commentUsers[2] },
  }
}

// 后端这几个字段是查询时 join 出来的, mock 里同样现算, 不在数据里存快照
function toNotification(n) {
  const from = commentUsers[n.from_user_id] ?? commentUsers[2]
  // 只有文章评论 / 回复才 join 文章标题; 说说通知的 article_id 是说说 id,
  // 拿去文章表里查会挂上一条同 id 的不相干文章
  const isArticle = n.type === 1 || n.type === 2
  return {
    ...n,
    from_nickname: from?.nickname ?? '未知用户',
    from_avatar: from?.avatar ?? '',
    article_title: isArticle ? (state.articles.find(a => a.id === n.article_id)?.title ?? '') : '',
  }
}

function toReply(c) {
  return {
    id: c.id,
    created_at: c.created_at,
    content: c.content,
    like_count: c.like_count,
    user_id: c.user_id,
    reply_user_id: c.reply_user_id,
    user: { info: commentUsers[c.user_id] ?? commentUsers[2] },
    reply_user: { info: commentUsers[c.reply_user_id] ?? commentUsers[2] },
  }
}

// 说说列表项: 昵称头像和评论数都是现算的, 与后端 join 出来的结构一致
function toTalk(t) {
  const user = commentUsers[t.user_id] ?? commentUsers[2]
  // 和后端一致: 只数顶级评论, 回复不算
  const count = state.comments.filter(e => e.type === 3 && e.topic_id === t.id && !e.parent_id).length
  return {
    ...t,
    nickname: user.nickname,
    avatar: user.avatar,
    comment_count: count,
  }
}

function paginate(list, { page_num = 1, page_size = 10 } = {}) {
  const num = Number(page_num) || 1
  const size = Number(page_size) || 10
  return {
    page_num: num,
    page_size: size,
    total: list.length,
    page_data: list.slice((num - 1) * size, num * size),
  }
}

// 搜索: 与后端一致, 命中关键字用 span 高亮
function highlight(text, keyword) {
  return text.replaceAll(keyword, `<mark>${keyword}</mark>`)
}

// 点赞/取消点赞: 同时维护当前用户的点赞集合与目标的点赞数
function toggleLike(set, target) {
  const idx = set.indexOf(target.id)
  if (idx > -1) {
    set.splice(idx, 1)
    target.like_count--
  }
  else {
    set.push(target.id)
    target.like_count++
  }
}

// 路由表: [method, 路径正则, 处理函数(params, body, 正则捕获组)]
const handlers = [
  ['POST', /^\/login$/, () => ok({ token: 'mock-token', ...state.user })],
  ['POST', /^\/register$/, () => ok(null)],
  ['POST', /^\/logout$/, () => ok(null)],
  ['GET', /^\/code$/, () => ok(null)],
  // 访客上报: 演示站没有真实统计, 直接成功, 免得 App 挂载时报未匹配的请求
  ['POST', /^\/report$/, () => ok(null)],

  ['GET', /^\/front\/about$/, () => ok(about)],
  ['GET', /^\/front\/page$/, () => ok(pages)],
  ['GET', /^\/front\/home$/, () => ok({
    article_count: state.articles.length,
    user_count: Object.keys(commentUsers).length,
    message_count: state.messages.length,
    category_count: categories.length,
    tag_count: tags.length,
    view_count: state.articles.reduce((sum, e) => sum + e.view_count, 0),
    blog_config: blogConfig,
  })],

  ['GET', /^\/front\/article\/list$/, (params) => {
    let list = state.articles
    if (params.category_id) {
      list = list.filter(e => e.category_id === Number(params.category_id))
    }
    if (params.tag_id) {
      list = list.filter(e => e.tag_ids.includes(Number(params.tag_id)))
    }
    // 与后端一致: 返回分页结构, 前台靠 total 渲染分页器
    const page = paginate(list, params)
    return ok({ ...page, page_data: page.page_data.map(toListItem) })
  }],

  ['GET', /^\/front\/article\/archive$/, (params) => {
    const list = state.articles.map(e => ({ id: e.id, title: e.title, created_at: e.created_at }))
    return ok(paginate(list, params))
  }],

  ['GET', /^\/front\/article\/archive\/years$/, (params) => {
    const size = Number(params.page_size) || 50
    const list = [...state.articles].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    const counts = new Map()
    for (const article of list) {
      const year = String(new Date(article.created_at).getFullYear())
      counts.set(year, (counts.get(year) ?? 0) + 1)
    }
    let newer = 0
    const years = [...counts.entries()]
      .sort((a, b) => Number(b[0]) - Number(a[0]))
      .map(([year, count]) => {
        const item = { year, count, page_num: Math.floor(newer / size) + 1 }
        newer += count
        return item
      })
    return ok(years)
  }],

  ['GET', /^\/front\/article\/random$/, () => {
    if (!state.articles.length) {
      return ok(null)
    }
    const article = state.articles[Math.floor(Math.random() * state.articles.length)]
    return ok({ id: article.id })
  }],
  ['GET', /^\/front\/article\/hot$/, (params) => {
    const limit = Math.min(Number(params.limit) || 5, 20)
    return ok([...state.articles]
      .sort((a, b) => b.view_count - a.view_count)
      .slice(0, limit)
      .map(e => ({ id: e.id, title: e.title, img: e.img, view_count: e.view_count })))
  }],

  ['GET', /^\/front\/article\/search$/, (params) => {
    const keyword = (params.keyword ?? '').trim()
    if (!keyword) {
      return ok([])
    }
    return ok(state.articles
      .filter(e => e.title.includes(keyword) || e.content.includes(keyword))
      .map(e => ({
        id: e.id,
        title: highlight(e.title, keyword),
        content: highlight(e.content, keyword),
        created_at: e.created_at,
        category: categories.find(c => c.id === e.category_id) ?? null,
      })))
  }],

  ['GET', /^\/front\/article\/search\/page$/, (params) => {
    const keyword = (params.keyword ?? '').trim()
    if (!keyword) {
      return ok(paginate([], params))
    }
    const list = state.articles
      .filter(e => e.title.includes(keyword) || e.content.includes(keyword))
      .map(e => ({
        id: e.id,
        title: highlight(e.title, keyword),
        content: highlight(e.content, keyword),
        created_at: e.created_at,
        category: categories.find(c => c.id === e.category_id) ?? null,
      }))
    return ok(paginate(list, params))
  }],

  ['POST', /^\/front\/article\/like\/(\d+)$/, (params, body, [id]) => {
    const article = state.articles.find(e => e.id === Number(id))
    if (!article) {
      return fail('文章不存在')
    }
    const set = state.user.article_like_set
    toggleLike(set, article)
    return ok(null)
  }],

  // 我赞过的文章: 和后端一致, 只返回公开且未删除的, 按发布时间倒序
  ['GET', /^\/front\/article\/liked$/, (params) => {
    const list = state.user.article_like_set
      .map(id => state.articles.find(e => e.id === id))
      .filter(e => e && !e.is_delete && e.status === 1)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id)
      .map(e => toListItem(e))
    return ok(paginate(list, params))
  }],

  ['GET', /^\/front\/article\/(\d+)$/, (params, body, [id]) => {
    const idx = state.articles.findIndex(e => e.id === Number(id))
    if (idx === -1) {
      return fail('文章不存在')
    }
    const article = state.articles[idx]
    article.view_count++
    return ok({
      ...toListItem(article),
      // 和后端一致: 只算顶级评论, 不含回复
      comment_count: state.comments.filter(e => e.type === 1 && e.topic_id === article.id && !e.parent_id).length,
      like_count: article.like_count,
      view_count: article.view_count,
      // 列表按时间倒序, 所以下一篇在前, 上一篇在后
      last_article: toBrief(state.articles[idx + 1]),
      next_article: toBrief(state.articles[idx - 1]),
      recommend_articles: state.articles.filter(e => e.id !== article.id).slice(0, 3).map(e => toBrief(e, true)),
      newest_articles: state.articles.slice(0, 5).map(e => toBrief(e, true)),
      // 专栏目录: 和后端一致按专栏序号升序, 未设序号的排在最前
      series_articles: article.series
        ? state.articles
            .filter(e => e.series === article.series && !e.is_delete)
            .sort((a, b) => a.series_order - b.series_order || new Date(a.created_at) - new Date(b.created_at) || a.id - b.id)
            .map(e => toBrief(e))
        : [],
      is_favorite: state.user.favorite_ids.includes(article.id),
    })
  }],

  ['POST', /^\/front\/article\/(\d+)\/favorite$/, (params, body, [id]) => {
    const articleId = Number(id)
    const ids = state.user.favorite_ids
    if (!ids.includes(articleId)) {
      ids.unshift(articleId)
    }
    return ok(null)
  }],

  ['DELETE', /^\/front\/article\/(\d+)\/favorite$/, (params, body, [id]) => {
    const articleId = Number(id)
    state.user.favorite_ids = state.user.favorite_ids.filter(e => e !== articleId)
    return ok(null)
  }],

  ['GET', /^\/front\/favorite\/list$/, (params) => {
    const list = state.user.favorite_ids
      .map(id => state.articles.find(e => e.id === id))
      .filter(Boolean)
      .map(e => ({ ...toListItem(e), favorited_at: new Date().toISOString() }))
    return ok(paginate(list, params))
  }],

  ['GET', /^\/front\/category\/list$/, () => ok(categories.map(c => ({
    ...c,
    Articles: null,
    article_count: state.articles.filter(a => a.category_id === c.id).length,
  })))],

  ['GET', /^\/front\/tag\/list$/, () => ok(tags.map(t => ({
    ...t,
    article_count: state.articles.filter(a => a.tag_ids.includes(t.id)).length,
  })))],

  ['GET', /^\/front\/series\/list$/, () => {
    const groups = new Map()
    for (const a of state.articles) {
      if (!a.series || a.is_delete)
        continue
      const g = groups.get(a.series) ?? { name: a.series, count: 0, cover: a.img, latest: 0 }
      g.count++
      g.latest = Math.max(g.latest, new Date(a.created_at).getTime())
      groups.set(a.series, g)
    }
    return ok([...groups.values()]
      .sort((a, b) => b.latest - a.latest || a.name.localeCompare(b.name))
      .map(({ latest, ...rest }) => rest))
  }],

  ['GET', /^\/front\/series$/, (params) => {
    const name = String(params.name ?? '').trim()
    const list = state.articles
      .filter(a => name && a.series === name && !a.is_delete)
      .sort((a, b) => a.series_order - b.series_order || new Date(a.created_at) - new Date(b.created_at) || a.id - b.id)
      .map(a => ({ id: a.id, img: a.img, title: a.title, desc: a.desc, created_at: a.created_at, series_order: a.series_order }))
    return ok({ name, articles: list })
  }],

  ['GET', /^\/front\/message\/list$/, () => ok(state.messages)],
  ['POST', /^\/front\/message$/, (params, body) => {
    state.messages.push({ id: Date.now(), created_at: new Date().toISOString(), ...body })
    return ok(null)
  }],

  ['GET', /^\/front\/link\/list$/, () => ok(links)],

  // 相册: 后端按加入顺序倒序, mock 数据本身就是这个顺序; 支持按合集筛选
  ['GET', /^\/front\/album$/, (params) => {
    const collectionId = Number(params.collection_id) || 0
    const filtered = collectionId > 0 ? album.filter(p => p.collection_id === collectionId) : album
    return ok(paginate(filtered, params))
  }],
  ['GET', /^\/front\/album\/collections$/, () => ok(
    albumCollections
      .slice()
      .sort((a, b) => a.sort - b.sort || a.id - b.id)
      .map(c => ({
        ...c,
        count: album.filter(p => p.collection_id === c.id).length,
        cover_url: album.find(p => p.collection_id === c.id)?.url ?? '',
      })),
  )],

  ['GET', /^\/front\/talk\/list$/, (params) => {
    const list = state.talks
      .filter(e => e.status === 1)
      .sort((a, b) => Number(b.is_top) - Number(a.is_top) || new Date(b.created_at) - new Date(a.created_at))
    const page = paginate(list, params)
    return ok({ ...page, page_data: page.page_data.map(toTalk) })
  }],

  ['GET', /^\/front\/talk\/(\d+)$/, (params, body, [id]) => {
    const talk = state.talks.find(e => e.id === Number(id) && e.status === 1)
    return talk ? ok(toTalk(talk)) : fail('说说不存在')
  }],

  ['GET', /^\/front\/comment\/list$/, (params) => {
    const type = Number(params.type ?? 1)
    const topicId = Number(params.topic_id ?? 0)
    const list = state.comments
      .filter(e => e.parent_id === 0 && e.type === type && e.topic_id === topicId)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    const page = paginate(list, params)
    return ok({ ...page, page_data: page.page_data.map(toComment) })
  }],

  ['GET', /^\/front\/comment\/replies\/(\d+)$/, (params, body, [id]) => {
    const list = state.comments
      .filter(e => e.parent_id === Number(id))
      .sort((a, b) => b.id - a.id)
    return ok(paginate(list, params).page_data.map(toReply))
  }],

  // 我的评论: 只列自己发的文章评论
  ['GET', /^\/front\/comment\/my$/, (params) => {
    const keyword = (params.keyword ?? '').trim()
    const title = id => state.articles.find(a => a.id === id)?.title ?? ''
    const list = state.comments
      .filter(e => e.user_id === state.user.id && e.type === 1)
      .filter(e => !keyword || e.content.includes(keyword) || title(e.topic_id).includes(keyword))
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .map(e => ({
        id: e.id,
        content: e.content,
        parent_id: e.parent_id,
        topic_id: e.topic_id,
        created_at: e.created_at,
        article_title: title(e.topic_id),
      }))
    return ok(paginate(list, params))
  }],

  // 删除自己的评论: 顶级评论会连同回复一起删除
  ['DELETE', /^\/front\/comment\/(\d+)$/, (params, body, [id]) => {
    const comment = state.comments.find(e => e.id === Number(id))
    if (!comment) {
      return fail('评论不存在')
    }
    if (comment.user_id !== state.user.id) {
      return fail('只能删除自己的评论')
    }
    const ids = [comment.id, ...state.comments.filter(e => e.parent_id === comment.id).map(e => e.id)]
    state.comments = state.comments.filter(e => !ids.includes(e.id))
    return ok(ids.length)
  }],

  // 通知定位: 目标在第几页顶级评论、回复挂在哪个顶级评论下和第几页
  ['GET', /^\/front\/comment\/locate\/(\d+)$/, (params, body, [id]) => {
    const comment = state.comments.find(e => e.id === Number(id))
    if (!comment) {
      return ok(null)
    }
    // 顶级评论按 id 倒序分页; 回复和它的楼在同一个主题下
    const rootId = comment.parent_id || comment.id
    const topSize = Math.max(1, Number(params.top_page_size) || 10)
    const roots = state.comments
      .filter(e => !e.parent_id && e.type === comment.type && e.topic_id === comment.topic_id)
      .sort((a, b) => b.id - a.id)
    const topIndex = roots.findIndex(e => e.id === rootId)
    const topPageNum = Math.floor(Math.max(0, topIndex) / topSize) + 1
    if (!comment.parent_id) {
      return ok({ top_page_num: topPageNum, parent_id: 0, page_num: 0 })
    }
    const size = Math.max(1, Number(params.page_size) || 5)
    const replies = state.comments
      .filter(e => e.parent_id === comment.parent_id)
      .sort((a, b) => b.id - a.id)
    const index = replies.findIndex(e => e.id === comment.id)
    return ok({
      top_page_num: topPageNum,
      parent_id: comment.parent_id,
      page_num: Math.floor(Math.max(0, index) / size) + 1,
    })
  }],

  ['POST', /^\/front\/comment$/, (params, body) => {
    state.comments.push({
      id: Date.now(),
      type: Number(body.type ?? 1),
      topic_id: Number(body.topic_id ?? 0),
      parent_id: Number(body.parent_id ?? 0),
      user_id: state.user.id,
      reply_user_id: Number(body.reply_user_id ?? 0),
      content: body.content,
      like_count: 0,
      created_at: new Date().toISOString(),
    })
    return ok(null)
  }],

  ['POST', /^\/front\/comment\/like\/(\d+)$/, (params, body, [id]) => {
    const comment = state.comments.find(e => e.id === Number(id))
    if (!comment) {
      return fail('评论不存在')
    }
    const set = state.user.comment_like_set
    toggleLike(set, comment)
    return ok(null)
  }],

  ['GET', /^\/front\/notification\/list$/, (params) => {
    let list = state.notifications
    if (params.is_read !== undefined && params.is_read !== '') {
      const isRead = params.is_read === true || params.is_read === 'true'
      list = list.filter(e => e.is_read === isRead)
    }
    const page = paginate(list, params)
    return ok({ ...page, page_data: page.page_data.map(toNotification) })
  }],
  ['GET', /^\/front\/notification\/unread$/, () => ok(state.notifications.filter(e => !e.is_read).length)],
  ['PUT', /^\/front\/notification\/read$/, (params, body) => {
    const ids = body?.ids ?? []
    let rows = 0
    for (const n of state.notifications) {
      // ids 为空表示全部已读, 与后端一致
      if ((!ids.length || ids.includes(n.id)) && !n.is_read) {
        n.is_read = true
        rows++
      }
    }
    return ok(rows)
  }],
  ['DELETE', /^\/front\/notification$/, (params, body) => {
    const ids = body?.ids ?? []
    const before = state.notifications.length
    state.notifications = state.notifications.filter(n => !ids.includes(n.id))
    return ok(before - state.notifications.length)
  }],

  ['GET', /^\/front\/user\/info$/, () => ok(state.user)],
  ['PUT', /^\/front\/user\/info$/, (params, body) => {
    Object.assign(state.user, body)
    return ok(null)
  }],
  // 演示站不校验旧密码, 直接成功; 前端会按约定退出并让用户重新登录
  ['PUT', /^\/front\/user\/password$/, () => ok(null)],
  // 登录框的「忘记密码」与重置页走 baseRequest, 路径没有 /front 前缀;
  // 演示站不发邮件也不校验验证码, 提交即成功
  ['POST', /^\/password\/forgot$/, () => ok(null)],
  ['POST', /^\/password\/reset$/, () => ok(null)],
]

/**
 * 路由表里是否有能处理这个请求的条目。
 * 单独暴露给一致性测试: api.js 新增接口却忘了补 mock 时, 演示站会 404,
 * 只有真的点到那个功能才会发现。
 */
export function matchMockRoute(method, path) {
  const upper = String(method).toUpperCase()
  return handlers.some(([m, re]) => m === upper && re.test(path))
}

/**
 * axios 适配器: 命中 mock 路由则返回假数据, 未命中返回 404
 * @param {import('axios').InternalAxiosRequestConfig} config
 */
export function mockAdapter(config) {
  const method = (config.method ?? 'get').toUpperCase()
  // baseURL 为 /api 或 /api/front, 去掉 /api 前缀后与路由表匹配
  const path = `${config.baseURL ?? ''}${config.url ?? ''}`.replace(/^\/api/, '').split('?')[0]

  let body = config.data
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    }
    catch {
      body = {}
    }
  }

  const matched = handlers.find(([m, re]) => m === method && re.test(path))
  const data = matched
    ? matched[2](config.params ?? {}, body ?? {}, path.match(matched[1]).slice(1))
    : fail(`[mock] 未定义的接口: ${method} ${path}`)

  if (!matched) {
    console.warn(`[mock] 未定义的接口: ${method} ${path}`)
  }

  return new Promise(resolve => setTimeout(resolve, DELAY, {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  }))
}
