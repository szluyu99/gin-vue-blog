import { describe, expect, it } from 'vitest'

import { diffLines } from './line-diff'

const oldSide = ops => ops.filter(op => op.type !== 'add').map(op => op.text)
const newSide = ops => ops.filter(op => op.type !== 'del').map(op => op.text)

describe('diffLines', () => {
  it('完全相同的文本没有增删', () => {
    const ops = diffLines('# 标题\n\n正文\n', '# 标题\n\n正文\n')
    expect(ops.every(op => op.type === 'same')).toBe(true)
    expect(ops).toHaveLength(4)
  })

  it('中间插入一行只多一条 add', () => {
    const ops = diffLines('a\nb\nc', 'a\nx\nb\nc')
    expect(ops.filter(op => op.type === 'add')).toEqual([{ type: 'add', text: 'x' }])
    expect(ops.filter(op => op.type === 'del')).toHaveLength(0)
    // 两边都能从 diff 还原出来, 这是差分最基本的正确性约束
    expect(oldSide(ops)).toEqual(['a', 'b', 'c'])
    expect(newSide(ops)).toEqual(['a', 'x', 'b', 'c'])
  })

  it('删除一行只多一条 del', () => {
    const ops = diffLines('a\nb\nc', 'a\nc')
    expect(ops.filter(op => op.type === 'del')).toEqual([{ type: 'del', text: 'b' }])
  })

  it('替换一行是 del + add', () => {
    const ops = diffLines('a\n旧内容\nc', 'a\n新内容\nc')
    expect(ops.filter(op => op.type !== 'same')).toEqual([
      { type: 'del', text: '旧内容' },
      { type: 'add', text: '新内容' },
    ])
  })

  it('空文本与有内容互相比', () => {
    expect(diffLines('', 'a\nb')).toEqual([
      { type: 'add', text: 'a' },
      { type: 'add', text: 'b' },
    ])
    expect(diffLines('a\nb', '')).toEqual([
      { type: 'del', text: 'a' },
      { type: 'del', text: 'b' },
    ])
    // 只有一段空行与完全空文本不是一回事: "\n" 是两个空行
    expect(diffLines('', '\n')).toEqual([
      { type: 'add', text: '' },
      { type: 'add', text: '' },
    ])
    expect(diffLines('', 'x')).toEqual([{ type: 'add', text: 'x' }])
  })

  it('换行符 CRLF 与 LF 视为同样的行', () => {
    const ops = diffLines('a\r\nb\r\n', 'a\nb\n')
    expect(ops.every(op => op.type === 'same')).toBe(true)
  })

  it('两个空文本没有差异', () => {
    expect(diffLines('', '')).toEqual([])
  })

  // 随机增删改若干轮, 每轮都要求能从 diff 还原出两边的原文
  it('随机编辑后仍能还原两边的文本', () => {
    let seed = 42
    const rand = (n) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    for (let round = 0; round < 40; round++) {
      const oldLines = Array.from({ length: rand(12) }, (_, i) => `行 ${i}-${rand(5)}`)
      const next = [...oldLines]
      for (let k = rand(4); k >= 0; k--) {
        if (next.length && rand(2)) {
          next.splice(rand(next.length), 1)
        }
        else {
          next.splice(rand(next.length + 1), 0, `新 ${rand(100)}`)
        }
      }
      const ops = diffLines(oldLines.join('\n'), next.join('\n'))
      expect(oldSide(ops)).toEqual(oldLines)
      expect(newSide(ops)).toEqual(next)
    }
  })

  // 历史版本可能有上万行: 先剥公共前后缀再 Myers, 只改行中的一段时也应该很快
  it('大文本只改一段时结果正确且不至于卡死', () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `第 ${i} 行`)
    const changed = [...lines]
    changed[2500] = '改过的一行'
    const start = Date.now()
    const ops = diffLines(lines.join('\n'), changed.join('\n'))
    expect(Date.now() - start).toBeLessThan(1000)
    expect(ops.filter(op => op.type !== 'same')).toEqual([
      { type: 'del', text: '第 2500 行' },
      { type: 'add', text: '改过的一行' },
    ])
  })
})
