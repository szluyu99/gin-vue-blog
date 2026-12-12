import { beforeEach, describe, expect, it, vi } from 'vitest'

let history

beforeEach(async () => {
  window.localStorage.clear()
  vi.resetModules()
  history = await import('./useReadHistory')
})

function article(id, title = `第 ${id} 篇`) {
  return { id, title, img: `/cover-${id}.png` }
}

describe('最近阅读(本地)', () => {
  it('按打开顺序倒序记录, 同一篇再读移到最前', () => {
    history.recordReadHistory(article(1))
    history.recordReadHistory(article(2))
    expect(history.readHistoryItems().value.map(item => item.id)).toEqual([2, 1])

    history.recordReadHistory(article(1))
    expect(history.readHistoryItems().value.map(item => item.id)).toEqual([1, 2])
    expect(history.readHistoryItems().value[0]).toMatchObject({ title: '第 1 篇', cover: '/cover-1.png' })
  })

  it('最多保留 40 篇, 超出丢掉最旧的', () => {
    for (let id = 1; id <= 45; id++) {
      history.recordReadHistory(article(id))
    }
    const items = history.readHistoryItems().value
    expect(items).toHaveLength(40)
    expect(items[0].id).toBe(45)
    expect(items.some(item => item.id <= 5)).toBe(false)
  })

  // 有人不想被记下看过什么: 暂停后不再追加, 已有记录保留
  it('可以暂停自动记录, 恢复后继续', () => {
    history.recordReadHistory(article(1))
    expect(history.setHistoryRecordingEnabled(false)).toBe(false)
    history.recordReadHistory(article(2))
    expect(history.readHistoryItems().value.map(item => item.id)).toEqual([1])

    history.setHistoryRecordingEnabled(true)
    history.recordReadHistory(article(3))
    expect(history.readHistoryItems().value.map(item => item.id)).toEqual([3, 1])
  })

  it('暂停选择刷新后仍然有效', async () => {
    history.setHistoryRecordingEnabled(false)
    vi.resetModules()
    const reloaded = await import('./useReadHistory')
    expect(reloaded.isHistoryRecordingEnabled()).toBe(false)
    reloaded.recordReadHistory(article(4))
    expect(reloaded.readHistoryItems().value).toHaveLength(0)
  })

  it('刷新后从 localStorage 读回来', async () => {
    history.recordReadHistory(article(7))
    vi.resetModules()
    const reloaded = await import('./useReadHistory')
    expect(reloaded.readHistoryItems().value.map(item => item.id)).toEqual([7])
  })

  it('坏数据 / 非法文章会被跳过', async () => {
    expect(history.recordReadHistory({ id: 0, title: '零' })).toBe(false)
    expect(history.recordReadHistory({ id: 3, title: ' ' })).toBe(false)
    expect(history.readHistoryItems().value).toHaveLength(0)

    window.localStorage.setItem('blog-read-history', JSON.stringify([
      { id: 1, title: '正常' },
      { id: 'x', title: '坏 id' },
      { id: 1, title: '重复' },
    ]))
    vi.resetModules()
    const again = await import('./useReadHistory')
    expect(again.readHistoryItems().value.map(item => item.title)).toEqual(['正常'])

    window.localStorage.setItem('blog-read-history', '{bad json')
    vi.resetModules()
    const broken = await import('./useReadHistory')
    expect(broken.readHistoryItems().value).toEqual([])
  })

  it('清空历史', () => {
    history.recordReadHistory(article(1))
    history.clearReadHistory()

    expect(history.readHistoryItems().value).toEqual([])
    expect(window.localStorage.getItem('blog-read-history')).toBeNull()
  })

  // 只清理超过 N 天的, 最近的记录要留着
  it('可以只清理 N 天前的记录', () => {
    const now = Date.now()
    const old = now - 40 * 24 * 60 * 60 * 1000
    history.mergeReadHistory([
      { id: 1, title: '旧记录', at: old },
      { id: 2, title: '新记录', at: now },
    ])

    expect(history.pruneReadHistory(30, now)).toBe(1)
    expect(history.readHistoryItems().value.map(item => item.id)).toEqual([2])

    // 没有可清理的时候返回 0, 不动存储
    expect(history.pruneReadHistory(30, now)).toBe(0)
  })

  // 列表卡片据此标「已读」, 非数字 id 不能误命中
  it('能判断一篇文章读过没有', () => {
    expect(history.hasReadHistory(1)).toBe(false)

    history.recordReadHistory(article(1))
    expect(history.hasReadHistory(1)).toBe(true)
    expect(history.hasReadHistory('1')).toBe(true)
    expect(history.hasReadHistory(2)).toBe(false)
    expect(history.hasReadHistory('x')).toBe(false)
  })

  // 关掉标记只是不显示, 记录本身还在; 再打开又能看到「已读」
  it('可以关掉已读标记', () => {
    history.recordReadHistory(article(1))
    expect(history.hasReadHistory(1)).toBe(true)

    history.setReadMarkEnabled(false)
    expect(history.hasReadHistory(1)).toBe(false)
    expect(history.readHistoryItems().value).toHaveLength(1)

    history.setReadMarkEnabled(true)
    expect(history.hasReadHistory(1)).toBe(true)
  })

  // 只想删掉误点开的一篇, 不用为它清空整个历史
  it('可以删掉单条记录', () => {
    history.recordReadHistory(article(1))
    history.recordReadHistory(article(2))

    expect(history.removeReadHistory(1)).toBe(true)
    expect(history.readHistoryItems().value.map(item => item.id)).toEqual([2])
    expect(JSON.parse(window.localStorage.getItem('blog-read-history')).map(item => item.id)).toEqual([2])

    // 不存在 / 非法 id 返回 false, 不动列表
    expect(history.removeReadHistory(99)).toBe(false)
    expect(history.removeReadHistory('x')).toBe(false)
    expect(history.readHistoryItems().value.map(item => item.id)).toEqual([2])
  })

  // 备份恢复: 同一篇取较新的记录, 非法条目跳过
  it('合并备份时按 id 去重', () => {
    history.recordReadHistory(article(1))
    const old = history.readHistoryItems().value[0]

    expect(history.mergeReadHistory([
      { id: 1, title: '新标题', at: old.at + 1000 },
      { id: 2, title: '第二篇', at: old.at },
      { id: 0, title: '坏数据' },
    ])).toBe(2)

    expect(history.readHistoryItems().value.map(item => item.title)).toEqual(['新标题', '第二篇'])
  })
})
