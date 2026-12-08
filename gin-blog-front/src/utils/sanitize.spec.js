import { describe, expect, it } from 'vitest'
import { decodeHtml, safeUrl, sanitizeHtml } from './sanitize'

describe('sanitizeHtml', () => {
  it('去掉 script 标签和事件属性', () => {
    const html = sanitizeHtml('<p>hi</p><script>alert(1)</script><img src="x" onerror="alert(1)">')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).toContain('<p>hi</p>')
  })

  it('去掉 javascript: 链接', () => {
    expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>')).not.toContain('javascript:')
  })

  it('保留普通标签和代码块 class', () => {
    const html = sanitizeHtml('<pre><code class="language-go">fmt.Println()</code></pre>')
    expect(html).toContain('class="language-go"')
  })

  it('给 target=_blank 的外链补 rel', () => {
    const html = sanitizeHtml('<a href="https://example.com" target="_blank">x</a>')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  // 正文里的站外链接原来在当前标签页跳走, 读者会丢掉阅读位置
  it('站外链接自动新窗口打开并补 rel', () => {
    const html = sanitizeHtml('<a href="https://example.com/post">x</a>')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('站内链接和锚点保持当前窗口', () => {
    for (const href of ['/article/1', '#section', `${window.location.origin}/article/1`]) {
      const html = sanitizeHtml(`<a href="${href}">x</a>`)
      expect(html).not.toContain('target="_blank"')
    }
  })

  // 作者显式写的 target 要尊重, 比如需要留在当前页的锚点跳转
  it('作者显式写的 target 不改写', () => {
    expect(sanitizeHtml('<a href="https://example.com" target="_self">x</a>')).toContain('target="_self"')
  })

  it('空值返回空字符串', () => {
    expect(sanitizeHtml(null)).toBe('')
    expect(sanitizeHtml('')).toBe('')
  })
})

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
