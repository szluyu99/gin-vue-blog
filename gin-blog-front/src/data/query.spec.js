import { describe, expect, it } from 'vitest'

import { toPlainText } from './query'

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
