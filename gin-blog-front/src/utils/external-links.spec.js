import { beforeEach, describe, expect, it } from 'vitest'

import { decorateExternalLinks } from './external-links'

const ORIGIN = 'https://blog.test'

function makeRoot(html) {
  const root = document.createElement('div')
  root.innerHTML = html
  return root
}

describe('正文外链处理', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('站外 http(s) 链接新窗口打开并补 rel / 图标类', () => {
    const root = makeRoot('<a href="https://example.com/post">外链</a>')
    expect(decorateExternalLinks(root, ORIGIN)).toBe(1)

    const link = root.querySelector('a')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    expect(link.getAttribute('rel')).toContain('noreferrer')
    expect(link.classList.contains('external-link')).toBe(true)
  })

  it('保留作者已有的 rel, 不覆盖 nofollow', () => {
    const root = makeRoot('<a href="https://example.com" rel="nofollow">外链</a>')
    decorateExternalLinks(root, ORIGIN)

    const rel = root.querySelector('a').getAttribute('rel').split(' ')
    expect(rel).toContain('nofollow')
    expect(rel).toContain('noopener')
  })

  it('站内绝对地址 / 相对地址 / 锚点不动', () => {
    const root = makeRoot(`
      <a href="https://blog.test/article/1">站内绝对</a>
      <a href="/article/2">站内相对</a>
      <a href="docs/a">相对</a>
      <a href="#section">锚点</a>
    `)
    expect(decorateExternalLinks(root, ORIGIN)).toBe(0)

    root.querySelectorAll('a').forEach((link) => {
      expect(link.hasAttribute('target')).toBe(false)
      expect(link.classList.contains('external-link')).toBe(false)
    })
  })

  it('mailto / tel / javascript / 协议相对地址按协议判断', () => {
    const root = makeRoot(`
      <a href="mailto:a@b.c">邮件</a>
      <a href="tel:123">电话</a>
      <a href="javascript:alert(1)">脚本</a>
      <a href="//cdn.example.com/x.png">协议相对</a>
    `)
    const count = decorateExternalLinks(root, ORIGIN)

    // 只有协议相对的 http(s) 外链被处理
    expect(count).toBe(1)
    expect(root.querySelector('a[href="//cdn.example.com/x.png"]').getAttribute('target')).toBe('_blank')
    expect(root.querySelector('a[href="mailto:a@b.c"]').hasAttribute('target')).toBe(false)
    expect(root.querySelector('a[href="javascript:alert(1)"]').hasAttribute('target')).toBe(false)
  })

  it('大写协议和空格也能识别', () => {
    const root = makeRoot('<a href="  HTTPS://Example.com/a  ">外链</a>')
    expect(decorateExternalLinks(root, ORIGIN)).toBe(1)
    expect(root.querySelector('a').getAttribute('target')).toBe('_blank')
  })

  it('没有 root 或 origin 非法时安全返回', () => {
    expect(decorateExternalLinks(null, ORIGIN)).toBe(0)
    expect(decorateExternalLinks(makeRoot('<a href="https://x.com">x</a>'), 'not a url')).toBe(0)
  })
})
