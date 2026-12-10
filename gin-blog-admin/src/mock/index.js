// 无后端 Mock 适配器: 通过替换 axios 的 adapter 拦截所有请求
// 开启方式: .env.development 中设置 VITE_USE_MOCK = true
import {
  about,
  album,
  albumCollections,
  articles,
  categories,
  comments,
  config,
  errorLogs,
  links,
  loginLogs,
  menus,
  messages,
  operationLogs,
  pages,
  resources,
  roles,
  tags,
  talks,
  uploads,
  users,
} from './data.js'

const DELAY = 200 // 模拟网络延迟 (ms)

// 运行期可变状态, 刷新页面后重置
const state = {
  articles: articles.map(e => ({ ...e })),
  categories: categories.map(e => ({ ...e })),
  tags: tags.map(e => ({ ...e })),
  comments: comments.map(e => ({ ...e })),
  messages: messages.map(e => ({ ...e })),
  links: links.map(e => ({ ...e })),
  talks: talks.map(e => ({ ...e })),
  logs: operationLogs.map(e => ({ ...e })),
  loginLogs: loginLogs.map(e => ({ ...e })),
  errorLogs: errorLogs.map(e => ({ ...e })),
  users: users.map(e => ({ ...e })),
  menus: menus.map(e => ({ ...e })),
  resources: resources.map(e => ({ ...e })),
  roles: roles.map(e => ({ ...e })),
  pages: pages.map(e => ({ ...e })),
  config: { ...config },
  uploads: uploads.map(e => ({ ...e })),
  album: album.map(e => ({ ...e })),
  albumCollections: albumCollections.map(e => ({ ...e })),
  about,
  onlineUserIds: [1],
}

let autoId = 1000
function nextId() {
  return ++autoId
}

function ok(data = null) {
  return { code: 0, message: 'OK', data }
}

function fail(message, code = 1) {
  return { code, message, data: null }
}

function nowISO() {
  return new Date().toISOString()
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

/**
 * 按查询条件过滤: 字符串条件做包含匹配, 其他做相等匹配
 * @param {any[]} list 待过滤列表
 * @param {object} params 查询参数
 * @param {Record<string, (item: any) => any>} fields 支持的查询字段 => 取值函数
 */
function filterList(list, params, fields) {
  return Object.entries(fields).reduce((result, [key, getValue]) => {
    const expected = params[key]
    if (expected === undefined || expected === null || expected === '') {
      return result
    }
    return result.filter((item) => {
      const actual = getValue(item)
      if (typeof expected === 'string' && typeof actual === 'string') {
        return actual.includes(expected)
      }
      if (typeof actual === 'boolean') {
        return actual === (expected === 'true' || expected === true)
      }
      return String(actual) === String(expected)
    })
  }, list)
}

// 新增或修改: 有 id 则合并, 否则追加
function upsert(list, data, extra = {}) {
  if (data.id) {
    const target = list.find(e => e.id === Number(data.id))
    if (!target) {
      return fail('数据不存在')
    }
    Object.assign(target, data, { updated_at: nowISO() }, extra)
    return ok(target)
  }
  const created = { ...data, ...extra, id: nextId(), created_at: nowISO(), updated_at: nowISO() }
  list.unshift(created)
  return ok(created)
}

// 批量删除: body 为 id 数组
function removeByIds(list, ids = []) {
  const set = new Set((Array.isArray(ids) ? ids : [ids]).map(Number))
  for (let i = list.length - 1; i >= 0; i--) {
    if (set.has(list[i].id)) {
      list.splice(i, 1)
    }
  }
  return ok(set.size)
}

// 扁平数据 => 树形结构 (菜单 / 资源)
function buildTree(list, mapper) {
  return list
    .filter(e => e.parent_id === 0)
    .map(e => ({
      ...mapper(e),
      children: list.filter(c => c.parent_id === e.id).map(c => ({ ...mapper(c), children: null })),
    }))
    .map(e => ({ ...e, children: e.children.length ? e.children : null }))
}

// 树形关键字搜索, 与后端一致: 命中子节点时保留它的祖先, 没命中的兄弟节点去掉。
// 只过滤顶层节点的话, 搜「文章列表」这种二级菜单会得到空列表。
function filterTree(nodes, keyword) {
  if (!nodes) {
    return null
  }
  const matched = nodes.flatMap((node) => {
    const children = filterTree(node.children, keyword)
    if (!children && !node.name.includes(keyword)) {
      return []
    }
    return [{ ...node, children: children?.length ? children : null }]
  })
  return matched.length ? matched : null
}

function toMenu(m) {
  return { ...m, created_at: '2024-01-01T10:00:00.000Z', updated_at: '2024-01-01T10:00:00.000Z', roles: null }
}

function toResource(r) {
  const { parent_id, ...rest } = r
  return { ...rest, created_at: '2024-01-01T10:00:00.000Z' }
}

// 树形选项 (菜单/资源选择器)
function toOptionTree(list) {
  return buildTree(list, e => ({ key: e.id, label: e.name }))
    .map(e => ({ key: e.key, label: e.label, children: e.children?.map(c => ({ key: c.key, label: c.label, children: null })) ?? null }))
}

function findTags(ids = []) {
  return ids.map(id => state.tags.find(t => t.id === id)).filter(Boolean)
}

function findCategory(id) {
  const category = state.categories.find(c => c.id === id)
  return category ? { ...category, Articles: null } : null
}

// 访问趋势: 造 14 天的假数据, 保持和后端一样的形状(日期升序, 每天都有值)
function viewTrend(days = 14) {
  const today = new Date()
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(today)
    d.setDate(d.getDate() - (days - 1 - i))
    return {
      date: d.toISOString().slice(0, 10),
      // 掺一个 0 进去, 好验证「没有访问的那天也要占一格」
      count: i % 7 === 3 ? 0 : 20 + ((i * 13) % 60),
    }
  })
}

// 文章列表项: 携带分类与标签
function toArticle(a) {
  const { tag_ids, ...rest } = a
  return { ...rest, tags: findTags(tag_ids), category: findCategory(a.category_id), user: null }
}

// 评论列表项: 后台展示需要昵称、头像、文章标题
function toComment(c) {
  const user = state.users.find(u => u.id === c.user_id)
  const replyUser = state.users.find(u => u.id === c.reply_user_id)
  const article = state.articles.find(a => a.id === c.topic_id)
  return {
    ...c,
    nickname: user?.info?.nickname ?? '匿名',
    avatar: user?.info?.avatar ?? '',
    reply_nickname: replyUser?.info?.nickname ?? '',
    // 和后端一致: 只有文章评论带 article, 且只有 id / title
    article: c.type === 1 && article ? { id: article.id, title: article.title } : null,
  }
}

// 用户列表项: 携带角色
function toUser(u) {
  const { role_ids, ...rest } = u
  return { ...rest, roles: role_ids.map(id => state.roles.find(r => r.id === id)).filter(Boolean) }
}

// 路由表: [method, 路径正则, 处理函数(params, body, 正则捕获组)]
const handlers = [
  ['POST', /^\/login$/, () => ok({ token: 'mock-token' })],
  ['GET', /^\/logout$/, () => ok()],
  ['POST', /^\/report$/, () => ok()],
  ['GET', /^\/home$/, () => ok({
    article_count: state.articles.filter(e => e.status === 1 && !e.is_delete).length,
    scheduled_count: state.articles.filter(e => e.status === 4 && !e.is_delete).length,
    user_count: state.users.length,
    message_count: state.messages.length,
    view_count: state.articles.reduce((sum, e) => sum + e.view_count, 0),
    view_trend: viewTrend(),
    visitor_area: [
      { area: '江苏', count: 42 },
      { area: '广东', count: 31 },
      { area: '北京', count: 18 },
      { area: '未知', count: 7 },
    ],
  })],

  // 文章
  ['GET', /^\/article\/list$/, (params) => {
    const list = filterList(state.articles, params, {
      title: e => e.title,
      type: e => e.type,
      status: e => e.status,
      category_id: e => e.category_id,
      is_delete: e => e.is_delete,
      series: e => e.series,
      tag_id: e => e.tag_ids.join(','),
    })
    const page = paginate(list, params)
    return ok({ ...page, page_data: page.page_data.map(toArticle) })
  }],
  // 专栏筛选下拉: 后台列表打开时就会拉, 未定义会让演示站每次都弹一条错误提示
  ['GET', /^\/article\/series\/list$/, () => ok([...new Set(state.articles.map(e => e.series).filter(Boolean))])],
  ['POST', /^\/article\/export$/, () => ok([])],
  ['POST', /^\/article\/import$/, () => ok()],
  // Mock 模式不维护修订历史, 返回空列表让页面正常降级
  ['GET', /^\/article\/revision\/list$/, () => ok([])],
  ['GET', /^\/article\/revision\/\d+$/, () => fail('Mock 模式没有历史版本')],
  ['POST', /^\/article\/revision\/restore$/, () => ok()],
  ['PUT', /^\/article\/soft-delete$/, (params, body) => {
    state.articles.filter(e => body.ids?.includes(e.id)).forEach(e => e.is_delete = body.is_delete)
    return ok()
  }],
  // 立即发布定时文章: 只动 status=4 的, 返回实际发布与跳过的数量
  ['PUT', /^\/article\/publish-now$/, (params, body) => {
    const ids = body.ids ?? []
    let published = 0
    state.articles
      .filter(e => ids.includes(e.id) && e.status === 4 && !e.is_delete)
      .forEach((e) => {
        e.status = 1
        e.publish_at = null
        published++
      })
    return ok({ published, skipped: ids.length - published })
  }],
  ['PUT', /^\/article\/top$/, (params, body) => {
    const article = state.articles.find(e => e.id === Number(body.id))
    if (!article) {
      return fail('文章不存在')
    }
    article.is_top = body.is_top
    return ok()
  }],
  ['POST', /^\/article$/, (params, body) => {
    // 分类与标签用名称提交, 不存在则自动创建
    const { category_name, tag_names = [], ...rest } = body
    let category = state.categories.find(e => e.name === category_name)
    if (category_name && !category) {
      category = { id: nextId(), name: category_name, created_at: nowISO(), updated_at: nowISO() }
      state.categories.unshift(category)
    }
    const tag_ids = tag_names.map((name) => {
      let tag = state.tags.find(e => e.name === name)
      if (!tag) {
        tag = { id: nextId(), name, created_at: nowISO(), updated_at: nowISO() }
        state.tags.unshift(tag)
      }
      return tag.id
    })
    return upsert(state.articles, rest, {
      category_id: category?.id ?? 0,
      tag_ids,
      img: rest.img || '',
      like_count: rest.like_count ?? 0,
      view_count: rest.view_count ?? 0,
      comment_count: rest.comment_count ?? 0,
    })
  }],
  ['DELETE', /^\/article$/, (params, body) => removeByIds(state.articles, body)],
  ['GET', /^\/article\/(\d+)$/, (params, body, [id]) => {
    const article = state.articles.find(e => e.id === Number(id))
    return article ? ok(toArticle(article)) : fail('文章不存在')
  }],

  // 分类
  ['GET', /^\/category\/list$/, (params) => {
    const list = filterList(state.categories, params, { name: e => e.name })
      .map(e => ({ ...e, Articles: null, article_count: state.articles.filter(a => a.category_id === e.id).length }))
    return ok(paginate(list, params))
  }],
  ['POST', /^\/category$/, (params, body) => upsert(state.categories, body)],
  ['DELETE', /^\/category$/, (params, body) => removeByIds(state.categories, body)],
  ['GET', /^\/category\/option$/, () => ok(state.categories.map(e => ({ value: e.id, label: e.name })))],

  // 标签
  ['GET', /^\/tag\/list$/, (params) => {
    const list = filterList(state.tags, params, { name: e => e.name })
      .map(e => ({ ...e, article_count: state.articles.filter(a => a.tag_ids.includes(e.id)).length }))
    return ok(paginate(list, params))
  }],
  ['POST', /^\/tag$/, (params, body) => upsert(state.tags, body)],
  ['DELETE', /^\/tag$/, (params, body) => removeByIds(state.tags, body)],
  ['GET', /^\/tag\/option$/, () => ok(state.tags.map(e => ({ value: e.id, label: e.name })))],

  // 留言
  ['GET', /^\/message\/list$/, (params) => {
    const list = filterList(state.messages, params, { nickname: e => e.nickname, is_review: e => e.is_review })
    return ok(paginate(list, params))
  }],
  ['DELETE', /^\/message$/, (params, body) => removeByIds(state.messages, body)],
  ['PUT', /^\/message\/review$/, (params, body) => {
    state.messages.filter(e => body.ids?.includes(e.id)).forEach(e => e.is_review = body.is_review)
    return ok()
  }],

  // 评论
  ['GET', /^\/comment\/list$/, (params) => {
    const list = filterList(state.comments.map(toComment), params, {
      nickname: e => e.nickname,
      type: e => e.type,
      is_review: e => e.is_review,
    })
    return ok(paginate(list, params))
  }],
  ['DELETE', /^\/comment$/, (params, body) => removeByIds(state.comments, body)],
  ['PUT', /^\/comment\/review$/, (params, body) => {
    state.comments.filter(e => body.ids?.includes(e.id)).forEach(e => e.is_review = body.is_review)
    return ok()
  }],

  // 友链
  ['GET', /^\/link\/list$/, params => ok(paginate(filterList(state.links, params, { name: e => e.name }), params))],
  ['POST', /^\/link$/, (params, body) => upsert(state.links, body)],
  ['DELETE', /^\/link$/, (params, body) => removeByIds(state.links, body)],

  // 说说: 后台能看到私密的, status=0 表示全部
  ['GET', /^\/talk\/list$/, (params) => {
    const list = Number(params.status) ? state.talks.filter(e => e.status === Number(params.status)) : state.talks
    return ok(paginate(list, params))
  }],
  ['GET', /^\/talk\/(\d+)$/, (params, body, [id]) => {
    const talk = state.talks.find(e => e.id === Number(id))
    return talk ? ok(talk) : fail('说说不存在')
  }],
  ['POST', /^\/talk$/, (params, body) => upsert(state.talks, body)],
  ['DELETE', /^\/talk$/, (params, body) => removeByIds(state.talks, body)],

  // 操作日志
  ['GET', /^\/operation\/log\/list$/, (params) => {
    const keyword = params.keyword
    const list = keyword
      ? state.logs.filter(e => `${e.opt_module}${e.opt_desc}${e.nickname}`.includes(keyword))
      : state.logs
    return ok(paginate(list, params))
  }],
  ['DELETE', /^\/operation\/log$/, (params, body) => removeByIds(state.logs, body)],

  // 登录日志
  ['GET', /^\/login\/log\/list$/, (params) => {
    const keyword = params.keyword
    const list = keyword
      ? state.loginLogs.filter(e => `${e.username}${e.nickname}${e.ip_address}`.includes(keyword))
      : state.loginLogs
    return ok(paginate(list, params))
  }],
  ['DELETE', /^\/login\/log$/, (params, body) => removeByIds(state.loginLogs, body)],

  // 前端错误日志: 上报接口不在后台, 这里只有查看和删除
  ['GET', /^\/error\/log\/list$/, (params) => {
    let list = state.errorLogs
    if (params.source) {
      list = list.filter(e => e.source === params.source)
    }
    if (params.keyword) {
      list = list.filter(e => `${e.message}${e.url}`.includes(params.keyword))
    }
    return ok(paginate(list, params))
  }],
  ['DELETE', /^\/error\/log$/, (params, body) => removeByIds(state.errorLogs, body)],

  // 用户
  ['GET', /^\/user\/info$/, () => {
    const user = state.users[0]
    return ok({ ...user.info, article_like_set: [], comment_like_set: [] })
  }],
  ['PUT', /^\/user\/current\/password$/, () => ok()],
  ['PUT', /^\/user\/current$/, (params, body) => {
    Object.assign(state.users[0].info, body)
    return ok()
  }],
  ['GET', /^\/user\/list$/, (params) => {
    const list = filterList(state.users, params, {
      username: e => e.username,
      nickname: e => e.info.nickname,
      login_type: e => e.login_type,
    })
    return ok({ ...paginate(list, params), page_data: paginate(list, params).page_data.map(toUser) })
  }],
  ['GET', /^\/user\/online$/, (params) => {
    const keyword = params.keyword
    const list = state.users
      .filter(e => state.onlineUserIds.includes(e.id))
      .filter(e => !keyword || e.info.nickname.includes(keyword) || e.username.includes(keyword))
    return ok(list.map(toUser))
  }],
  ['POST', /^\/user\/offline\/(\d+)$/, (params, body, [id]) => {
    state.onlineUserIds = state.onlineUserIds.filter(e => e !== Number(id))
    return ok()
  }],
  ['PUT', /^\/user\/disable$/, (params, body) => {
    const user = state.users.find(e => e.id === Number(body.id))
    if (!user) {
      return fail('用户不存在')
    }
    user.is_disable = body.is_disable
    return ok()
  }],
  ['PUT', /^\/user$/, (params, body) => {
    const user = state.users.find(e => e.id === Number(body.id))
    if (!user) {
      return fail('用户不存在')
    }
    Object.assign(user, { role_ids: body.role_ids ?? user.role_ids })
    Object.assign(user.info, { nickname: body.nickname ?? user.info.nickname })
    return ok()
  }],

  // 网站设置
  ['GET', /^\/config$/, () => ok(state.config)],
  ['PATCH', /^\/config$/, (params, body) => {
    Object.assign(state.config, body)
    return ok()
  }],
  ['GET', /^\/setting\/about$/, () => ok(state.about)],
  ['PUT', /^\/setting\/about$/, (params, body) => {
    state.about = body.content ?? body.about ?? state.about
    return ok()
  }],

  // 媒体库
  ['GET', /^\/upload\/list$/, (params) => {
    const filtered = filterList(state.uploads, params, {
      keyword: e => `${e.name} ${e.url}`,
    })
    return ok(paginate(filtered, params))
  }],
  ['DELETE', /^\/upload$/, (params, body) => removeByIds(state.uploads, body)],
  ['GET', /^\/upload\/usage$/, () => ok({
    count: state.uploads.length,
    total_size: state.uploads.reduce((sum, e) => sum + (e.size ?? 0), 0),
  })],
  // 相册: 维护 state.album 与媒体库的 in_album 标记, 演示站里和后台行为一致
  ['GET', /^\/album\/list$/, params => ok(paginate(state.album, params))],
  ['GET', /^\/album\/collections$/, () => ok(
    state.albumCollections
      .slice()
      .sort((a, b) => a.sort - b.sort || a.id - b.id)
      .map(c => ({
        ...c,
        count: state.album.filter(p => p.collection_id === c.id).length,
        cover_url: state.album.find(p => p.collection_id === c.id)?.url ?? '',
      })),
  )],
  ['POST', /^\/album\/collection$/, (params, body) => {
    const name = (body.name ?? '').trim()
    if (!name) {
      return fail('合集名称不能为空')
    }
    if (state.albumCollections.some(c => c.name === name)) {
      return fail('合集名称已存在')
    }
    const item = { id: nextId(), name, sort: state.albumCollections.length }
    state.albumCollections.push(item)
    return ok(item)
  }],
  ['PATCH', /^\/album\/collection$/, (params, body) => {
    const item = state.albumCollections.find(c => c.id === Number(body.id))
    if (!item) {
      return fail('相册合集不存在')
    }
    const name = (body.name ?? '').trim()
    if (!name) {
      return fail('合集名称不能为空')
    }
    if (state.albumCollections.some(c => c.id !== item.id && c.name === name)) {
      return fail('合集名称已存在')
    }
    item.name = name
    state.album.filter(p => p.collection_id === item.id).forEach((p) => {
      p.collection_name = name
    })
    return ok(null)
  }],
  ['DELETE', /^\/album\/collection$/, (params) => {
    const id = Number(params.id)
    const index = state.albumCollections.findIndex(c => c.id === id)
    if (index < 0) {
      return fail('相册合集不存在')
    }
    state.albumCollections.splice(index, 1)
    state.album.filter(p => p.collection_id === id).forEach((p) => {
      p.collection_id = 0
      p.collection_name = ''
    })
    return ok(null)
  }],
  ['PUT', /^\/album\/collection\/batch$/, (params, body) => {
    const ids = body.upload_ids ?? []
    const collectionId = Number(body.collection_id) || 0
    const collection = state.albumCollections.find(c => c.id === collectionId)
    if (collectionId > 0 && !collection) {
      return fail('相册合集不存在')
    }
    let updated = 0
    state.album.filter(p => ids.includes(p.upload_id)).forEach((p) => {
      p.collection_id = collectionId
      p.collection_name = collection?.name ?? ''
      updated++
    })
    return ok(updated)
  }],
  ['PUT', /^\/album\/collection$/, (params, body) => {
    const photo = state.album.find(p => p.upload_id === Number(body.upload_id))
    if (!photo) {
      return fail('相册照片不存在')
    }
    const collectionId = Number(body.collection_id) || 0
    const collection = state.albumCollections.find(c => c.id === collectionId)
    if (collectionId > 0 && !collection) {
      return fail('相册合集不存在')
    }
    photo.collection_id = collectionId
    photo.collection_name = collection?.name ?? ''
    return ok(null)
  }],
  ['PUT', /^\/album$/, (params, body) => {
    const ids = body.upload_ids ?? []
    let added = 0
    state.uploads.filter(e => ids.includes(e.id) && !e.in_album).forEach((e) => {
      e.in_album = true
      added++
      state.album.unshift({
        id: nextId(),
        upload_id: e.id,
        url: e.url,
        name: e.name,
        caption: '',
        sort: 0,
        created_at: nowISO(),
      })
    })
    return ok(added)
  }],
  ['PATCH', /^\/album$/, (params, body) => {
    const photo = state.album.find(e => e.upload_id === Number(body.upload_id))
    if (!photo) {
      return fail('相册照片不存在')
    }
    photo.caption = (body.caption ?? '').trim()
    return ok(null)
  }],
  ['PUT', /^\/album\/move$/, (params, body) => {
    const index = state.album.findIndex(e => e.id === Number(body.id))
    if (index < 0) {
      return fail('相册照片不存在')
    }
    const target = body.direction === 'up' ? index - 1 : index + 1
    if (target >= 0 && target < state.album.length) {
      const [item] = state.album.splice(index, 1)
      state.album.splice(target, 0, item)
    }
    return ok(null)
  }],
  ['DELETE', /^\/album$/, (params, body) => {
    const ids = body.upload_ids ?? []
    let removed = 0
    state.uploads.filter(e => ids.includes(e.id) && e.in_album).forEach((e) => {
      e.in_album = false
      removed++
    })
    state.album = state.album.filter(e => !ids.includes(e.upload_id))
    return ok(removed)
  }],

  // 菜单
  ['GET', /^\/menu\/user\/list$/, () => ok(buildTree(state.menus, toMenu))],
  ['GET', /^\/menu\/list$/, (params) => {
    const tree = buildTree(state.menus, toMenu)
    return ok(params.keyword ? (filterTree(tree, params.keyword) ?? []) : tree)
  }],
  ['GET', /^\/menu\/option$/, () => ok(toOptionTree(state.menus))],
  ['POST', /^\/menu$/, (params, body) => upsert(state.menus, body, { parent_id: body.parent_id ?? 0 })],
  ['DELETE', /^\/menu\/(\d+)$/, (params, body, [id]) => removeByIds(state.menus, [Number(id)])],

  // 接口资源
  ['GET', /^\/resource\/list$/, (params) => {
    const tree = buildTree(state.resources, toResource)
    return ok(params.keyword ? (filterTree(tree, params.keyword) ?? []) : tree)
  }],
  ['GET', /^\/resource\/option$/, () => ok(toOptionTree(state.resources))],
  ['POST', /^\/resource$/, (params, body) => upsert(state.resources, body, { parent_id: body.parent_id ?? 0 })],
  ['PUT', /^\/resource\/anonymous$/, (params, body) => {
    const resource = state.resources.find(e => e.id === Number(body.id))
    if (!resource) {
      return fail('资源不存在')
    }
    resource.is_anonymous = body.is_anonymous
    return ok()
  }],
  ['DELETE', /^\/resource\/(\d+)$/, (params, body, [id]) => removeByIds(state.resources, [Number(id)])],

  // 角色
  ['GET', /^\/role\/list$/, (params) => {
    const list = filterList(state.roles, params, { name: e => e.name, label: e => e.label })
    return ok(paginate(list, params))
  }],
  ['GET', /^\/role\/option$/, () => ok(state.roles.map(e => ({ value: e.id, label: e.name })))],
  ['POST', /^\/role$/, (params, body) => upsert(state.roles, body, {
    resource_ids: body.resource_ids ?? [],
    menu_ids: body.menu_ids ?? [],
  })],
  ['DELETE', /^\/role$/, (params, body) => removeByIds(state.roles, body)],

  // 页面
  ['GET', /^\/page\/list$/, () => ok(state.pages)],
  ['POST', /^\/page$/, (params, body) => upsert(state.pages, body)],
  ['DELETE', /^\/page$/, (params, body) => removeByIds(state.pages, body)],
]

/**
 * axios 适配器: 命中 mock 路由则返回假数据, 未命中返回错误
 * @param {import('axios').InternalAxiosRequestConfig} requestConfig
 */
export function mockAdapter(requestConfig) {
  const method = (requestConfig.method ?? 'get').toUpperCase()
  // baseURL 为 /api, 去掉前缀后与路由表匹配
  const path = `${requestConfig.baseURL ?? ''}${requestConfig.url ?? ''}`.replace(/^\/api/, '').split('?')[0]

  let body = requestConfig.data
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    }
    catch {
      body = {}
    }
  }

  const matched = handlers.find(([m, re]) => m === method && re.test(path))
  if (!matched) {
    console.warn(`[mock] 未定义的接口: ${method} ${path}`)
  }
  const data = matched
    ? matched[2](requestConfig.params ?? {}, body ?? {}, path.match(matched[1]).slice(1))
    : fail(`[mock] 未定义的接口: ${method} ${path}`)

  return new Promise(resolve => setTimeout(resolve, DELAY, {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config: requestConfig,
  }))
}
