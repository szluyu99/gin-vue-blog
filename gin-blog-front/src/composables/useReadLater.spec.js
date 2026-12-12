import { beforeEach, describe, expect, it, vi } from 'vitest'

let later

beforeEach(async () => {
  window.localStorage.clear()
  // 模块级缓存了列表, 每个用例重新加载一份, 互不影响
  vi.resetModules()
  later = await import('./useReadLater')
})

function article(id, title = `第 ${id} 篇`) {
  return { id, title, img: `/cover-${id}.png` }
}

describe('稍后读(本地)', () => {
  it('加入后可以在列表里查到, 再点一次移出', () => {
    expect(later.hasReadLater(1)).toBe(false)

    expect(later.toggleReadLater(article(1))).toBe(true)
    expect(later.hasReadLater(1)).toBe(true)
    expect(later.readLaterItems().value[0]).toMatchObject({ id: 1, title: '第 1 篇', cover: '/cover-1.png' })

    expect(later.toggleReadLater(article(1))).toBe(false)
    expect(later.hasReadLater(1)).toBe(false)
    expect(later.readLaterItems().value).toHaveLength(0)
  })

  it('最多保留 60 篇, 超出丢掉最旧的', () => {
    for (let id = 1; id <= 65; id++) {
      later.toggleReadLater(article(id))
    }
    const items = later.readLaterItems().value
    expect(items).toHaveLength(60)
    // 最后加入的最靠前, 最早加入的已经被挤掉
    expect(items[0].id).toBe(65)
    expect(items.some(item => item.id <= 5)).toBe(false)
  })

  it('刷新后从 localStorage 读回来', async () => {
    later.toggleReadLater(article(7))
    later.toggleReadLater(article(8))

    vi.resetModules()
    const reloaded = await import('./useReadLater')
    expect(reloaded.readLaterItems().value.map(item => item.id)).toEqual([8, 7])
    expect(reloaded.hasReadLater(7)).toBe(true)
  })

  it('存储里的坏数据不会让列表崩掉', async () => {
    window.localStorage.setItem('blog-read-later', '{bad json')
    vi.resetModules()
    const reloaded = await import('./useReadLater')
    expect(reloaded.readLaterItems().value).toEqual([])

    window.localStorage.setItem('blog-read-later', JSON.stringify([
      { id: 1, title: '正常' },
      { id: 'x', title: '坏 id' },
      { id: 2, title: '   ' },
      { id: 1, title: '重复' },
    ]))
    vi.resetModules()
    const again = await import('./useReadLater')
    expect(again.readLaterItems().value.map(item => item.title)).toEqual(['正常'])
  })

  it('没有标题 / 合法 id 的文章不加入', () => {
    expect(later.toggleReadLater({ id: 0, title: '零' })).toBe(false)
    expect(later.toggleReadLater({ id: 3, title: '  ' })).toBe(false)
    expect(later.readLaterItems().value).toHaveLength(0)
  })

  it('单篇移出和清空', () => {
    later.toggleReadLater(article(1))
    later.toggleReadLater(article(2))

    expect(later.removeReadLater(1)).toBe(true)
    expect(later.readLaterItems().value.map(item => item.id)).toEqual([2])

    later.clearReadLater()
    expect(later.readLaterItems().value).toEqual([])
    expect(window.localStorage.getItem('blog-read-later')).toBeNull()
  })

  // 备份恢复: 同一篇取较新的记录, 非法条目跳过
  it('合并备份时按 id 去重', () => {
    later.toggleReadLater({ id: 1, title: '旧标题' })
    const old = later.readLaterItems().value[0]

    expect(later.mergeReadLater([
      { id: 1, title: '新标题', at: old.at + 1000 },
      { id: 2, title: '另一篇', at: old.at },
      { id: 0, title: '坏数据' },
    ])).toBe(2)

    expect(later.readLaterItems().value.map(item => item.title)).toEqual(['新标题', '另一篇'])
  })
})
