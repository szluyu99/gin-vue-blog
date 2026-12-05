import { describe, expect, it } from 'vitest'

import { lazyLoadImages } from './article-content'

function makeRoot(html) {
  const el = document.createElement('div')
  el.innerHTML = html
  return el
}

describe('正文图片懒加载', () => {
  it('给没有 loading 的图片补 lazy 和 async', () => {
    const root = makeRoot('<img src="/a.png"><p><img src="/b.png"></p>')

    expect(lazyLoadImages(root)).toBe(2)

    root.querySelectorAll('img').forEach((img) => {
      expect(img.getAttribute('loading')).toBe('lazy')
      expect(img.getAttribute('decoding')).toBe('async')
    })
  })

  it('作者显式写了的 loading 不覆盖', () => {
    const root = makeRoot('<img src="/a.png" loading="eager"><img src="/b.png">')

    expect(lazyLoadImages(root)).toBe(1)
    expect(root.querySelectorAll('img')[0].getAttribute('loading')).toBe('eager')
    expect(root.querySelectorAll('img')[1].getAttribute('loading')).toBe('lazy')
  })

  it('容器为空或为 null 时不报错', () => {
    expect(lazyLoadImages(null)).toBe(0)
    expect(lazyLoadImages(makeRoot('<p>没有图</p>'))).toBe(0)
  })
})
