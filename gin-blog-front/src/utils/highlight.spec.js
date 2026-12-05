import { describe, expect, it } from 'vitest'

import { escapeHtml, highlightText } from './highlight'

describe('搜索结果高亮', () => {
  it('把关键字包进 mark, 不区分大小写', () => {
    expect(highlightText('Hello Go, go lang', 'go')).toBe(
      'Hello <mark class="bg-yellow-200 px-0.5 text-inherit">Go</mark>, '
      + '<mark class="bg-yellow-200 px-0.5 text-inherit">go</mark> lang',
    )
  })

  it('关键字为空时只转义原文本', () => {
    expect(highlightText('<b>标题</b>', '  ')).toBe('&lt;b&gt;标题&lt;/b&gt;')
  })

  // 标题里带 HTML/脚本时不能原样回到页面, 高亮只作用于转义后的文本
  it('先转义再高亮, 不会引入 XSS', () => {
    const result = highlightText('<img src=x onerror=alert(1)> img', 'img')

    expect(result).not.toContain('<img')
    expect(result).toContain('&lt;')
    expect(result).toContain('<mark')
    expect(escapeHtml('<script>')).toBe('&lt;script&gt;')
  })

  it('正则元字符按普通字符匹配', () => {
    expect(highlightText('a.b (c)', '.')).toContain('<mark class="bg-yellow-200 px-0.5 text-inherit">.</mark>')
  })
})
