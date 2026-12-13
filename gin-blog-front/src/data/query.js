/*
纯函数的列表查询: 分页、归档年份、关键字搜索。
静态内容源在浏览器里用它们模拟后端的查询语义, 不依赖任何运行时环境,
构建脚本 (Node) 也能直接 import。
*/

/**
 * 与后端一致的分页结构
 * @param {any[]} list
 * @param {{ page_num?: number | string, page_size?: number | string }} params
 */
export function paginate(list, { page_num = 1, page_size = 10 } = {}) {
  const num = Math.max(1, Number(page_num) || 1)
  const size = Math.max(1, Number(page_size) || 10)
  return {
    page_num: num,
    page_size: size,
    total: list.length,
    page_data: list.slice((num - 1) * size, num * size),
  }
}

/**
 * 归档年份: 每年多少篇, 以及这一年第一篇落在第几页 (归档页按年跳转用)
 * @param {{ created_at: string }[]} list 按发布时间倒序的归档列表
 * @param {number | string} pageSize 归档页每页条数
 */
export function archiveYears(list, pageSize = 50) {
  const size = Math.max(1, Number(pageSize) || 50)
  const counts = new Map()
  for (const article of list) {
    const year = String(new Date(article.created_at).getFullYear())
    counts.set(year, (counts.get(year) ?? 0) + 1)
  }
  let newer = 0
  return [...counts.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([year, count]) => {
      const item = { year, count, page_num: Math.floor(newer / size) + 1 }
      newer += count
      return item
    })
}

/**
 * Markdown 正文转成用于搜索的纯文本: 去掉代码块、图片、HTML 标签和排版记号,
 * 链接只留文字。静态站的搜索索引要整份下载, 这些内容搜不到也显示不了, 只占体积
 * @param {string} markdown
 */
export function toPlainText(markdown) {
  return String(markdown ?? '')
    // 围栏写成三个以上的 ` / ~ 时, 多出来的部分落在后面的 [^\n]* 里, 一样能配上
    .replace(/^(`{3}|~{3})[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|[>\-*+]|\d+\.)\s+/gm, '')
    .replace(/(\*{1,3}|_{2,3}|~~)(\S[\s\S]*?)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 按分类 / 标签筛选文章列表。演示数据是原始文章 (category_id / tag_ids),
 * 静态站导出的列表项已经是 category / tags 对象, 两种形状都认
 * @param {any[]} list
 * @param {{ category_id?: number | string, tag_id?: number | string }} params
 */
export function filterArticles(list, { category_id, tag_id } = {}) {
  const categoryId = Number(category_id) || 0
  const tagId = Number(tag_id) || 0
  return list.filter((article) => {
    if (categoryId && (article.category_id ?? article.category?.id) !== categoryId) {
      return false
    }
    if (tagId) {
      const tagIds = article.tag_ids ?? (article.tags ?? []).map(tag => tag.id)
      return tagIds.includes(tagId)
    }
    return true
  })
}

/** 与后端一致: 命中的关键字用 mark 包起来 */
export function highlight(text, keyword) {
  return String(text ?? '').replaceAll(keyword, `<mark>${keyword}</mark>`)
}

/**
 * 标题或正文包含关键字的文章, 结构与后端搜索接口一致
 * @param {{ id: number, title: string, content: string, created_at: string, category: any }[]} index
 * @param {string} keyword
 */
export function searchIndex(index, keyword) {
  const word = String(keyword ?? '').trim()
  if (!word) {
    return []
  }
  return index
    .filter(e => e.title.includes(word) || e.content.includes(word))
    .map(e => ({
      id: e.id,
      title: highlight(e.title, word),
      content: highlight(e.content, word),
      created_at: e.created_at,
      category: e.category ?? null,
    }))
}
