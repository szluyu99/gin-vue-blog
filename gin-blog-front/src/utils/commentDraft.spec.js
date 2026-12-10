import { beforeEach, describe, expect, it, vi } from 'vitest'

import { clearDraft, loadDraft, saveDraft } from './commentDraft'

const root = { type: 1, topicId: 12, scope: 'root' }
const reply = { type: 1, topicId: 12, scope: 'reply' }

beforeEach(() => {
  localStorage.clear()
})

describe('评论草稿', () => {
  it('保存后能读回来', () => {
    saveDraft(root, '写了一半的评论')
    expect(loadDraft(root)).toBe('写了一半的评论')
  })

  it('正文框和回复框互不覆盖', () => {
    saveDraft(root, '正文')
    saveDraft(reply, '回复')

    expect(loadDraft(root)).toBe('正文')
    expect(loadDraft(reply)).toBe('回复')
  })

  it('不同文章 / 不同类型的草稿互不影响', () => {
    saveDraft(root, '文章 12')
    saveDraft({ ...root, topicId: 13 }, '文章 13')
    saveDraft({ ...root, type: 2 }, '友链页')

    expect(loadDraft(root)).toBe('文章 12')
    expect(loadDraft({ ...root, topicId: 13 })).toBe('文章 13')
    expect(loadDraft({ ...root, type: 2 })).toBe('友链页')
  })

  it('空白内容不占存储, 会把旧草稿清掉', () => {
    saveDraft(root, '旧草稿')
    saveDraft(root, '   \n ')

    expect(loadDraft(root)).toBe('')
  })

  it('清掉之后读回来是空字符串', () => {
    saveDraft(root, '要丢弃的草稿')
    clearDraft(root)

    expect(loadDraft(root)).toBe('')
  })

  it('友链页这种主题 id 为 0 的也能存', () => {
    const linkPage = { type: 2, topicId: 0, scope: 'root' }
    saveDraft(linkPage, '友链留言')

    expect(loadDraft(linkPage)).toBe('友链留言')
  })

  it('localStorage 抛错时静默跳过, 不把评论功能拖垮', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })

    expect(() => saveDraft(root, '禁用存储')).not.toThrow()
    expect(loadDraft(root)).toBe('')
    expect(() => clearDraft(root)).not.toThrow()

    getItem.mockRestore()
    setItem.mockRestore()
  })
})
