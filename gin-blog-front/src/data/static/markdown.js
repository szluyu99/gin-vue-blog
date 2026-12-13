/*
Markdown 内容目录 -> 静态站快照 (与 scripts/export-static-data.mjs 的 --mock / --api 产物同构)。
这样不用起后端、也不用写数据库, 一个 Markdown 目录就能生成整站。

目录格式见仓库根目录的 content/README.md。
这里只能用相对路径 import, 不能用 @/ 别名和 import.meta.env: 构建脚本直接用 Node 跑。
*/
import { toPlainText } from '../query.js'
import { FILES } from './snapshot.js'

/**
 * 解析文件头 (front matter)。只支持博客常用的 YAML 子集:
 * `key: 值`、行内数组 `[a, b]`, 以及 key 下面缩进 / 顶格的 `- 项` 列表。
 * 不引依赖: 这一层要能在构建脚本里直接跑, 也免得为一个子集多养一个包
 * @param {string} text
 * @returns {{ data: Record<string, any>, body: string }} data 是文件头里的字段, body 是去掉文件头的正文
 */
export function parseFrontMatter(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '')
  const match = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) {
    return { data: {}, body: src }
  }
  const data = {}
  let listKey = ''
  for (const raw of match[1].split(/\r?\n/)) {
    const line = raw.replace(/[ \t]+$/, '')
    if (!line.trim() || line.trimStart().startsWith('#')) {
      continue
    }
    const item = line.match(/^[ \t]*-[ \t]+(\S.*)$/)
    if (item && listKey) {
      data[listKey].push(coerce(item[1]))
      continue
    }
    // 用第一个冒号切分, 值里还可能再有冒号 (时间、URL)
    const colon = line.indexOf(':')
    if (colon <= 0) {
      continue
    }
    const key = line.slice(0, colon).trim()
    if (!/^[A-Z_][\w-]*$/i.test(key)) {
      continue
    }
    const value = line.slice(colon + 1).trim()
    listKey = ''
    if (value === '') {
      // 空值后面可能跟一个列表
      data[key] = []
      listKey = key
      continue
    }
    const inlineList = value.match(/^\[(.*)\]$/)
    if (inlineList) {
      data[key] = inlineList[1].split(',').map(e => coerce(e.trim())).filter(e => e !== '')
      continue
    }
    data[key] = coerce(value)
  }
  return { data, body: src.slice(match[0].length) }
}

function coerce(raw) {
  const value = String(raw ?? '').trim()
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith('\'') && value.endsWith('\''))) {
    return value.slice(1, -1)
  }
  if (value === 'true') {
    return true
  }
  if (value === 'false') {
    return false
  }
  if (/^-?\d+(?:\.\d+)?$/.test(value)) {
    return Number(value)
  }
  return value
}

function firstHeading(markdown) {
  const heading = String(markdown ?? '').match(/^#{1,6}[ \t]+(\S.*)$/m)
  return heading ? heading[1].trim() : ''
}

function toIso(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString()
}

/** 摘要: 文件头没写就取正文前 80 个字 */
function excerpt(body, desc) {
  if (desc) {
    return String(desc)
  }
  return toPlainText(body).slice(0, 80)
}

function uniqueNames(values) {
  return [...new Set(values.filter(Boolean).map(v => String(v).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

function withIds(names) {
  return names.map((name, index) => ({ id: index + 1, name }))
}

/**
 * @param {{
 *   config?: Record<string, any>,
 *   about?: string,
 *   links?: any[],
 *   talks?: { text: string, data?: Record<string, any> }[],
 *   seriesMeta?: Record<string, { cover?: string }>,
 *   posts: { name: string, text: string, mtime?: number }[],
 *   now?: string,
 * }} input
 */
export function buildContentSnapshot({ config = {}, about = '', links = [], talks = [], seriesMeta = {}, posts = [], now = new Date().toISOString() }) {
  const issues = []
  const parsed = posts
    .map((post) => {
      const { data, body } = parseFrontMatter(post.text)
      if (data.draft === true || data.draft === 'true') {
        return null
      }
      const fallbackDate = post.mtime ? new Date(post.mtime).toISOString() : now
      const created = toIso(data.date ?? data.created_at, fallbackDate)
      if (!data.date && !data.created_at) {
        issues.push(`${post.name}: 没有写 date, 用文件修改时间 ${created.slice(0, 10)}`)
      }
      return {
        name: post.name,
        explicitId: Number(data.id) || 0,
        title: String(data.title || firstHeading(body) || post.name.replace(/\.md$/i, '')),
        body: body.trim(),
        created_at: created,
        updated_at: toIso(data.updated ?? data.updated_at, created),
        category: data.category ? String(data.category) : '',
        tags: [].concat(data.tags ?? data.tag ?? []).map(String).filter(Boolean),
        cover: String(data.cover ?? data.img ?? ''),
        desc: excerpt(body, data.desc ?? data.description),
        series: data.series ? String(data.series) : '',
        series_order: Number(data.series_order ?? data.order) || 0,
        is_top: data.top === true || data.is_top === true,
      }
    })
    .filter(Boolean)

  // 先按时间升序编号, 往后新增的文章 id 只会越来越大, 已有文章的地址不变。
  // 想固定地址 (或者从别处迁移过来) 就在文件头写 id
  const chronological = [...parsed].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.name.localeCompare(b.name))
  const usedIds = new Set(chronological.map(e => e.explicitId).filter(Boolean))
  let nextId = 1
  for (const post of chronological) {
    if (!post.explicitId) {
      while (usedIds.has(nextId)) {
        nextId++
      }
      post.explicitId = nextId
      usedIds.add(nextId)
    }
    post.id = post.explicitId
  }
  const articles = [...chronological].sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id)

  const categories = withIds(uniqueNames(articles.map(e => e.category)))
  const tags = withIds(uniqueNames(articles.flatMap(e => e.tags)))
  const categoryOf = name => categories.find(e => e.name === name) ?? null
  const tagsOf = names => names.map(name => tags.find(e => e.name === name)).filter(Boolean)

  const articleCount = name => articles.filter(e => e.category === name).length
  const tagCount = name => articles.filter(e => e.tags.includes(name)).length

  const listItem = article => ({
    id: article.id,
    title: article.title,
    img: article.cover,
    desc: article.desc,
    content: article.body,
    created_at: article.created_at,
    updated_at: article.updated_at,
    category: categoryOf(article.category),
    tags: tagsOf(article.tags),
    user: null,
    like_count: 0,
    view_count: 0,
    favorite_count: 0,
    is_top: article.is_top,
    series: article.series,
    series_order: article.series_order,
  })
  const brief = (article, withDate = false) => article
    ? (withDate
        ? { id: article.id, img: article.cover, title: article.title, created_at: article.created_at }
        : { id: article.id, img: article.cover, title: article.title })
    : { id: 0, img: '', title: '' }

  const seriesNames = uniqueNames(articles.map(e => e.series))
  const seriesArticles = name => articles
    .filter(e => e.series === name)
    .sort((a, b) => a.series_order - b.series_order || new Date(a.created_at) - new Date(b.created_at) || a.id - b.id)

  const details = {}
  for (const [index, article] of articles.entries()) {
    details[FILES.article(article.id)] = {
      ...listItem(article),
      comment_count: 0,
      // 列表按时间倒序, 所以下一篇在前, 上一篇在后
      last_article: brief(articles[index + 1]),
      next_article: brief(articles[index - 1]),
      recommend_articles: articles.filter(e => e.id !== article.id).slice(0, 3).map(e => brief(e, true)),
      newest_articles: articles.slice(0, 5).map(e => brief(e, true)),
      series_articles: article.series ? seriesArticles(article.series).map(e => brief(e)) : [],
      is_favorite: false,
    }
  }

  const blogConfig = {
    website_name: config.website_name || config.name || '我的博客',
    website_author: config.website_author || config.author || '',
    website_intro: config.website_intro || config.intro || '',
    website_notice: config.website_notice || config.notice || '',
    website_createtime: config.website_createtime || (articles.length ? articles[articles.length - 1].created_at : now),
    website_record: config.website_record || config.record || '',
    website_avatar: config.website_avatar || config.avatar || '',
    article_cover: config.article_cover || '',
    user_avatar: config.user_avatar || config.website_avatar || config.avatar || '',
    tourist_avatar: config.tourist_avatar || '',
    github: config.github || '',
    gitee: config.gitee || '',
    qq: config.qq || '',
    is_comment_review: 'false',
    is_message_review: 'false',
  }

  const site = {
    about: about ? parseFrontMatter(about).body.trim() : '',
    // 分类页借用 pageList 里 label=category 的封面, 没配就不显示
    pages: config.pages ?? [],
    home: {
      article_count: articles.length,
      user_count: 1,
      message_count: 0,
      category_count: categories.length,
      tag_count: tags.length,
      view_count: 0,
      blog_config: blogConfig,
    },
    categories: categories.map(e => ({ ...e, article_count: articleCount(e.name) })),
    tags: tags.map(e => ({ ...e, article_count: tagCount(e.name) })),
    series: seriesNames.map(name => ({
      name,
      count: seriesArticles(name).length,
      cover: seriesMeta[name]?.cover || seriesArticles(name)[0]?.cover || '',
    })),
    messages: [],
    links: links.map((link, index) => ({
      id: index + 1,
      name: link.name ?? '',
      avatar: link.avatar ?? '',
      address: link.address ?? link.url ?? '',
      intro: link.intro ?? link.desc ?? '',
    })),
    albumCollections: [],
  }

  return {
    issues,
    files: {
      [FILES.site]: site,
      [FILES.articles]: articles.map(listItem),
      [FILES.archive]: articles.map(e => ({ id: e.id, title: e.title, created_at: e.created_at })),
      // 没有阅读量, 榜单按发布时间取前 20
      [FILES.hot]: articles.slice(0, 20).map(e => ({ id: e.id, title: e.title, img: e.cover, view_count: 0 })),
      [FILES.search]: articles.map(e => ({
        id: e.id,
        title: e.title,
        content: toPlainText(e.body),
        created_at: e.created_at,
        category: e.category ? { id: categoryOf(e.category).id, name: e.category } : null,
      })),
      [FILES.series]: Object.fromEntries(seriesNames.map(name => [name, {
        name,
        articles: seriesArticles(name).map(e => ({
          id: e.id,
          img: e.cover,
          title: e.title,
          desc: e.desc,
          created_at: e.created_at,
          series_order: e.series_order,
        })),
      }])),
      [FILES.talks]: talks.map((talk, index) => {
        const data = talk.data ?? parseFrontMatter(talk.text).data
        return {
          id: Number(data.id) || index + 1,
          user_id: 1,
          content: (talk.data ? talk.text : parseFrontMatter(talk.text).body).trim(),
          status: 1,
          is_top: data.top === true || data.is_top === true,
          created_at: toIso(data.date, now),
          nickname: config.website_author || config.author || '',
          avatar: blogConfig.user_avatar,
          comment_count: 0,
        }
      }),
      [FILES.album]: [],
      ...details,
    },
  }
}
