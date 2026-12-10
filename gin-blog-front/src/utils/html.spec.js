import { describe, expect, it } from 'vitest'

import { decodeHtml, safeUrl } from './html'

describe('safeUrl', () => {
  it('只放行 http(s)', () => {
    expect(safeUrl('https://example.com')).toBe('https://example.com')
    expect(safeUrl(' http://example.com ')).toBe('http://example.com')
  })

  it('拒绝 javascript: / data: / 相对地址', () => {
    expect(safeUrl('javascript:alert(1)')).toBe('')
    expect(safeUrl('JavaScript:alert(1)')).toBe('')
    expect(safeUrl('data:text/html,<script>alert(1)</script>')).toBe('')
    expect(safeUrl('/admin')).toBe('')
    expect(safeUrl('//example.com')).toBe('')
    expect(safeUrl(undefined)).toBe('')
  })
})

describe('decodeHtml', () => {
  it('把存储时的 HTML 实体还原成字面量', () => {
    expect(decodeHtml('I&#39;m &lt;ok&gt; &amp; good')).toBe('I\'m <ok> & good')
  })

  it('还原后不会变成可执行 HTML', () => {
    expect(decodeHtml('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>')
  })

  it('空值返回空字符串', () => {
    expect(decodeHtml(null)).toBe('')
  })
})
