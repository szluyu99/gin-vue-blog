import { afterEach, describe, expect, it } from 'vitest'
import { IMG_PLACEHOLDER, installImageFallback } from '@/utils'

let cleanup

afterEach(() => {
  cleanup?.()
  cleanup = null
  document.body.innerHTML = ''
})

function makeImage(src = 'https://broken.example.com/a.png') {
  const img = document.createElement('img')
  img.src = src
  document.body.appendChild(img)
  return img
}

describe('installImageFallback', () => {
  it('图片加载失败时换成内联占位图', () => {
    cleanup = installImageFallback(document)
    const img = makeImage()

    // error 事件不冒泡, 走的是 document 上的捕获监听
    img.dispatchEvent(new Event('error'))

    expect(img.src).toBe(IMG_PLACEHOLDER)
    expect(img.dataset.fallbackApplied).toBe('1')
  })

  it('正文里 v-html 渲染的图片也能兜底', () => {
    cleanup = installImageFallback(document)
    document.body.innerHTML = '<article><p><img src="https://cdn.example.com/dead.png"></p></article>'

    document.querySelector('img').dispatchEvent(new Event('error'))

    expect(document.querySelector('img').src).toBe(IMG_PLACEHOLDER)
  })

  it('占位图再次触发 error 不会重复替换', () => {
    cleanup = installImageFallback(document)
    const img = makeImage()

    img.dispatchEvent(new Event('error'))
    img.dispatchEvent(new Event('error'))

    expect(img.src).toBe(IMG_PLACEHOLDER)
    expect(img.dataset.fallbackApplied).toBe('1')
  })

  it('脚本等非图片元素的 error 不受影响', () => {
    cleanup = installImageFallback(document)
    const script = document.createElement('script')
    document.body.appendChild(script)

    script.dispatchEvent(new Event('error'))

    expect(script.dataset.fallbackApplied).toBeUndefined()
  })

  // 带 srcset 的图(首页封面故事)失败时, 只改 src 不生效, 浏览器仍按候选找
  it('srcset 图片失败时先摘掉候选再换占位图', () => {
    cleanup = installImageFallback(document)
    document.body.innerHTML = '<img src="/api/thumb?name=a.png&w=1280" srcset="/api/thumb?name=a.png&w=640 640w, /api/thumb?name=a.png&w=1280 1280w" sizes="100vw">'
    const img = document.querySelector('img')

    img.dispatchEvent(new Event('error'))

    expect(img.src).toBe(IMG_PLACEHOLDER)
    expect(img.hasAttribute('srcset')).toBe(false)
    expect(img.hasAttribute('sizes')).toBe(false)
  })

  // 正文图片换成占位图后, 再点开放大只会看到同一张占位图
  it('正文占位图不再保留放大入口', () => {
    cleanup = installImageFallback(document)
    document.body.innerHTML = '<img class="content-img-zoom" tabindex="0" role="button" aria-label="查看大图" src="https://dead.example.com/a.png">'
    const img = document.querySelector('img')

    img.dispatchEvent(new Event('error'))

    expect(img.src).toBe(IMG_PLACEHOLDER)
    expect(img.classList.contains('content-img-zoom')).toBe(false)
    expect(img.hasAttribute('tabindex')).toBe(false)
    expect(img.hasAttribute('role')).toBe(false)
    expect(img.hasAttribute('aria-label')).toBe(false)
  })

  it('取消监听后不再替换', () => {
    const stop = installImageFallback(document)
    stop()
    const img = makeImage()

    img.dispatchEvent(new Event('error'))

    expect(img.dataset.fallbackApplied).toBeUndefined()
    expect(img.src).toBe('https://broken.example.com/a.png')
  })
})
