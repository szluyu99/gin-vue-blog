import { describe, expect, it } from 'vitest'

import { filterArticles, toPlainText } from './query'

describe('搜索索引的纯文本', () => {
  // 代码块、图片地址搜到了也没法在结果里展示, 只占静态索引的体积
  it('去掉代码块、图片、HTML 标签和 Markdown 记号', () => {
    const md = [
      '# 标题',
      '',
      '正文**加粗**和`code`，[链接文字](https://example.com)',
      '',
      '```go',
      'func main() {}',
      '```',
      '',
      '![配图](/images/a.png)<br>',
      '> 引用',
      '- 列表项',
      '1. 第一步',
    ].join('\n')
    expect(toPlainText(md)).toBe('标题 正文加粗和code，链接文字 引用 列表项 第一步')
  })

  it('波浪线代码块同样去掉', () => {
    expect(toPlainText('前\n~~~\nconst a = 1\n~~~\n后')).toBe('前 后')
  })

  it('空内容返回空串', () => {
    expect(toPlainText(undefined)).toBe('')
    expect(toPlainText('')).toBe('')
  })
})

// 演示数据是原始文章 (category_id / tag_ids), 静态站导出的列表项是 category / tags 对象,
// 同一个筛选函数要都认, 否则静态站的分类 / 标签页会空
describe('filterArticles', () => {
  const raw = [
    { id: 1, category_id: 2, tag_ids: [5, 6] },
    { id: 2, category_id: 1, tag_ids: [6] },
  ]
  const exported = [
    { id: 1, category: { id: 2, name: '前端' }, tags: [{ id: 5 }, { id: 6 }] },
    { id: 2, category: { id: 1, name: '后端' }, tags: [{ id: 6 }] },
  ]

  it('按分类筛选两种数据形状结果一致', () => {
    expect(filterArticles(raw, { category_id: 2 }).map(e => e.id)).toEqual([1])
    expect(filterArticles(exported, { category_id: 2 }).map(e => e.id)).toEqual([1])
  })

  it('按标签筛选两种数据形状结果一致', () => {
    expect(filterArticles(raw, { tag_id: 5 }).map(e => e.id)).toEqual([1])
    expect(filterArticles(exported, { tag_id: 5 }).map(e => e.id)).toEqual([1])
  })

  // 查询串里的空值 ("") 不能当成 0 号分类把结果全筛掉
  it('没有筛选条件时原样返回', () => {
    expect(filterArticles(raw, {})).toHaveLength(2)
    expect(filterArticles(raw, { category_id: '', tag_id: '' })).toHaveLength(2)
  })
})
