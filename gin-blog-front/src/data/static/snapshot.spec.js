import { describe, expect, it } from 'vitest'

import { buildSnapshot, FILES } from './snapshot'

// 一个最小的「后端」: 每页最多给 3 条, 不管请求要多少
function fakeBackend({ articles = 7, cap = 3 } = {}) {
  const list = Array.from({ length: articles }, (_, i) => ({ id: i + 1, title: `第${i + 1}篇`, created_at: '2026-01-01' }))
  const calls = []
  const page = (rows, { page_num }) => {
    const start = (page_num - 1) * cap
    return { page_num, page_size: cap, total: rows.length, page_data: rows.slice(start, start + cap) }
  }
  const fetcher = async (path, params = {}) => {
    calls.push({ path, params })
    if (path === '/front/article/list' || path === '/front/article/archive') {
      return page(list, params)
    }
    if (path === '/front/talk/list' || path === '/front/album') {
      return page([], params)
    }
    const detail = path.match(/^\/front\/article\/(\d+)$/)
    if (detail) {
      return { ...list[Number(detail[1]) - 1], content: '## 正文\n\n```js\nconst secret = 1\n```\n![图](/a.png)', category: { id: 1, name: '后端', Articles: null }, is_favorite: true }
    }
    if (path === '/front/series/list') {
      return [{ name: 'Go 入门', count: 1 }]
    }
    if (path === '/front/series') {
      return { name: params.name, articles: [] }
    }
    return []
  }
  return { fetcher, calls }
}

describe('静态数据快照', () => {
  // 后端会把 page_size 夹到上限, 不能按自己请求的条数判断翻完了没有
  it('分页接口按 total 翻到底, 不受后端每页上限影响', async () => {
    const { fetcher } = fakeBackend({ articles: 7, cap: 3 })
    const files = await buildSnapshot(fetcher)
    expect(files[FILES.articles].map(e => e.id)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(files[FILES.archive]).toHaveLength(7)
  })

  it('每篇文章一个详情文件, 专栏按名字索引', async () => {
    const { fetcher } = fakeBackend({ articles: 2 })
    const files = await buildSnapshot(fetcher)
    expect(files[FILES.article(1)].title).toBe('第1篇')
    expect(files[FILES.article(2)]).toBeDefined()
    expect(files[FILES.series]['Go 入门']).toEqual({ name: 'Go 入门', articles: [] })
  })

  // 导出用的账号收藏过的文章, 不能在静态站上对所有访客显示「已收藏」
  // 搜索索引整份下载: 代码块、图片地址搜到了也没法展示, 不该占体积
  it('详情不带导出时的收藏状态, 搜索索引只留展示字段和纯文本正文', async () => {
    const { fetcher } = fakeBackend({ articles: 1 })
    const files = await buildSnapshot(fetcher)
    expect(files[FILES.article(1)].is_favorite).toBe(false)
    expect(files[FILES.search]).toEqual([
      { id: 1, title: '第1篇', content: '正文', created_at: '2026-01-01', category: { id: 1, name: '后端' } },
    ])
  })
})
