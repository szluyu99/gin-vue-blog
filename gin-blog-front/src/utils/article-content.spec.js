import { describe, expect, it } from 'vitest'

import { lazyLoadImages, lazyLoadImagesInHtml, wrapWideTablesInHtml } from './article-content'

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

describe('交给 v-html 之前补懒加载', () => {
  it('html 字符串里的图片补上 lazy, 作者写的 loading 不动', () => {
    const out = lazyLoadImagesInHtml('<p><img src="/a.png" alt="a"></p><img src="/b.png" loading="eager">')
    const root = makeRoot(out)
    const imgs = root.querySelectorAll('img')
    expect(imgs[0].getAttribute('loading')).toBe('lazy')
    expect(imgs[0].getAttribute('decoding')).toBe('async')
    expect(imgs[0].getAttribute('alt')).toBe('a')
    expect(imgs[1].getAttribute('loading')).toBe('eager')
  })

  it('没有图片或为空时原样返回', () => {
    expect(lazyLoadImagesInHtml('<p>纯文字 &amp; 符号</p>')).toBe('<p>纯文字 &amp; 符号</p>')
    expect(lazyLoadImagesInHtml('')).toBe('')
    expect(lazyLoadImagesInHtml(null)).toBe('')
  })
})

describe('正文表格横向滚动', () => {
  it('给表格包一层可聚焦的滚动容器', () => {
    const out = wrapWideTablesInHtml('<p>前文</p><table><tbody><tr><td>很宽的单元格</td></tr></tbody></table><p>后文</p>')
    const root = makeRoot(out)
    const wrap = root.querySelector('.table-scroll')

    expect(wrap).not.toBeNull()
    expect(wrap.getAttribute('role')).toBe('region')
    expect(wrap.getAttribute('tabindex')).toBe('0')
    expect(wrap.getAttribute('aria-label')).toContain('横向滚动')
    expect(wrap.querySelector('table')).not.toBeNull()
    // 表格前后的内容顺序不变
    expect(root.innerHTML.indexOf('前文')).toBeLessThan(root.innerHTML.indexOf('table-scroll'))
    expect(root.innerHTML.indexOf('table-scroll')).toBeLessThan(root.innerHTML.indexOf('后文'))
  })

  it('多个表格各自包一层, 已经包过的不重复包', () => {
    const out = wrapWideTablesInHtml('<table><tr><td>a</td></tr></table><table><tr><td>b</td></tr></table>')
    expect(makeRoot(out).querySelectorAll('.table-scroll')).toHaveLength(2)

    const twice = wrapWideTablesInHtml(out)
    expect(makeRoot(twice).querySelectorAll('.table-scroll')).toHaveLength(2)
  })

  it('没有表格或为空时原样返回', () => {
    expect(wrapWideTablesInHtml('<p>纯文字</p>')).toBe('<p>纯文字</p>')
    expect(wrapWideTablesInHtml('')).toBe('')
    expect(wrapWideTablesInHtml(null)).toBe('')
  })
})
