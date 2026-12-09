import { describe, expect, it } from 'vitest'

import { enhanceContentImagesInHtml, findZoomableImage, lazyLoadImages, lazyLoadImagesInHtml, wrapWideTablesInHtml } from './article-content'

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

describe('正文图片点击放大', () => {
  it('给图片补上可聚焦和按钮语义, alt 进可访问名称', () => {
    const root = makeRoot(enhanceContentImagesInHtml('<p><img src="/a.png" alt="架构图"></p><img src="/b.png">'))

    const withAlt = root.querySelector('img[alt="架构图"]')
    expect(withAlt.classList.contains('content-img-zoom')).toBe(true)
    expect(withAlt.getAttribute('tabindex')).toBe('0')
    expect(withAlt.getAttribute('role')).toBe('button')
    expect(withAlt.getAttribute('aria-label')).toBe('查看大图：架构图')

    const noAlt = root.querySelector('img[src="/b.png"]')
    expect(noAlt.getAttribute('aria-label')).toBe('查看大图')
  })

  it('链接里的图片和没有地址的图片不处理', () => {
    const root = makeRoot(enhanceContentImagesInHtml('<a href="/x"><img src="/a.png"></a><img>'))

    expect(root.querySelector('a img').classList.contains('content-img-zoom')).toBe(false)
    expect(root.querySelector('img:not([src])').classList.contains('content-img-zoom')).toBe(false)
  })

  it('没有图片或为空时原样返回', () => {
    expect(enhanceContentImagesInHtml('<p>纯文字</p>')).toBe('<p>纯文字</p>')
    expect(enhanceContentImagesInHtml('')).toBe('')
    expect(enhanceContentImagesInHtml(null)).toBe('')
  })

  it('事件委托只认标好的图片', () => {
    const root = makeRoot(enhanceContentImagesInHtml('<p><img src="/a.png"></p>'))
    const plain = document.createElement('img')
    plain.setAttribute('src', '/plain.png')

    expect(findZoomableImage(root.querySelector('img'))).not.toBeNull()
    expect(findZoomableImage(plain)).toBeNull()
    expect(findZoomableImage(root.querySelector('p'))).toBeNull()
    expect(findZoomableImage(null)).toBeNull()
  })

  it('换成占位图的图片不再可放大', () => {
    const root = makeRoot(enhanceContentImagesInHtml('<img src="/a.png">'))
    const img = root.querySelector('img')
    img.dataset.fallbackApplied = '1'

    expect(findZoomableImage(img)).toBeNull()
  })
})

describe('正文图片图注', () => {
  // Markdown 的 ![alt](src "说明") 里 title 是作者写的图注,
  // 原来只有鼠标悬停 tooltip 能看到, 触屏完全看不到
  it('独立图片的 title 变成图片下方的图注', () => {
    const root = makeRoot(enhanceContentImagesInHtml('<p><img src="/a.png" alt="架构" title="整体架构"></p>'))

    const figure = root.querySelector('figure.content-figure')
    expect(figure).toBeTruthy()
    expect(figure.querySelector('figcaption').textContent).toBe('整体架构')
    // 包进 figure 后仍然可以点开放大
    expect(figure.querySelector('img').classList.contains('content-img-zoom')).toBe(true)
  })

  it('链接图片也能加图注, 链接整条搬进 figure', () => {
    const root = makeRoot(enhanceContentImagesInHtml('<p><a href="/x"><img src="/a.png" title="点击查看"></a></p>'))

    const figure = root.querySelector('figure.content-figure')
    expect(figure.querySelector('a').getAttribute('href')).toBe('/x')
    expect(figure.querySelector('figcaption').textContent).toBe('点击查看')
  })

  it('行内图片、没有 title 或段落里还有文字时不包图注', () => {
    const root = makeRoot(enhanceContentImagesInHtml(
      '<p>文字<img src="/a.png" title="图"></p>'
      + '<p><img src="/b.png"><img src="/c.png" title="图"></p>'
      + '<p><img src="/d.png"></p>',
    ))

    expect(root.querySelectorAll('figure.content-figure')).toHaveLength(0)
  })
})

describe('正文插图缩略图', () => {
  it('本地上传的静态插图换成缩略图 srcset, 原图留给放大层', () => {
    const root = makeRoot(enhanceContentImagesInHtml('<img src="/public/uploaded/a.png" alt="架构图">'))
    const img = root.querySelector('img')

    expect(img.dataset.original).toBe('/public/uploaded/a.png')
    expect(img.getAttribute('src')).toContain('/thumb?name=a.png')
    expect(img.getAttribute('src')).toContain('w=1280')
    const srcset = img.getAttribute('srcset')
    expect(srcset).toContain('640w')
    expect(srcset).toContain('960w')
    expect(srcset).toContain('1280w')
    expect(img.getAttribute('sizes')).toBe('(min-width: 1024px) 800px, 100vw')
    expect(img.getAttribute('tabindex')).toBe('0')
  })

  it('外链图片和 GIF 保持原地址', () => {
    const root = makeRoot(enhanceContentImagesInHtml(
      '<img src="https://cdn.example.com/a.png"><img src="public/uploaded/a.gif">',
    ))
    const external = root.querySelector('img[src^="https://"]')
    const gif = root.querySelector('img[src$=".gif"]')

    expect(external.dataset.original).toBeUndefined()
    expect(external.hasAttribute('srcset')).toBe(false)
    expect(gif.dataset.original).toBeUndefined()
    expect(gif.hasAttribute('srcset')).toBe(false)
  })

  // 回归: 以前只看路径结尾的 /uploaded/, 外链目录恰好同名就被换成本站缩略图
  it('路径以 /uploaded/ 结尾的外链也不改写', () => {
    const root = makeRoot(enhanceContentImagesInHtml(
      '<img src="https://cdn.example.com/uploaded/a.png"><img src="//cdn.example.com/uploaded/b.png">',
    ))
    const [https, relative] = root.querySelectorAll('img')

    expect(https.getAttribute('src')).toBe('https://cdn.example.com/uploaded/a.png')
    expect(https.dataset.original).toBeUndefined()
    expect(https.hasAttribute('srcset')).toBe(false)
    expect(relative.getAttribute('src')).toBe('//cdn.example.com/uploaded/b.png')
    expect(relative.dataset.original).toBeUndefined()
    expect(relative.hasAttribute('srcset')).toBe(false)
  })

  it('链接里的本地上传图片也换缩略图, 只是不做放大', () => {
    const root = makeRoot(enhanceContentImagesInHtml('<a href="/x"><img src="/public/uploaded/a.png"></a>'))
    const img = root.querySelector('img')

    expect(img.dataset.original).toBe('/public/uploaded/a.png')
    expect(img.getAttribute('src')).toContain('/thumb?name=a.png')
    expect(img.classList.contains('content-img-zoom')).toBe(false)
  })
})
