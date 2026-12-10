import { afterEach, describe, expect, it, vi } from 'vitest'

import { useContentImageZoom } from './useContentImageZoom'

function image(src) {
  const img = document.createElement('img')
  img.className = 'content-img-zoom'
  img.setAttribute('src', src)
  img.setAttribute('alt', src)
  return img
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('正文图片放大接线', () => {
  // 打开第二张时把整组图片和下标一起传给放大层, 之后可以左右切换
  it('把正文里的图片整组交给放大层', () => {
    const root = document.createElement('div')
    root.className = 'article-content'
    const [first, second, third] = ['/a.png', '/b.png', '/c.png'].map(image)
    root.append(first, second, third)
    document.body.append(root)

    const { imageZoom, handleContentClick } = useContentImageZoom()
    const show = vi.fn()
    imageZoom.value = { show }

    handleContentClick({ target: second })

    expect(show).toHaveBeenCalledTimes(1)
    const [src, alt, gallery, index] = show.mock.calls[0]
    expect(src).toBe('/b.png')
    expect(alt).toBe('/b.png')
    expect(gallery.map(item => item.src)).toEqual(['/a.png', '/b.png', '/c.png'])
    // jsdom 没有 currentSrc, 退回到实际渲染的 src; 放大层先显示它
    expect(gallery[1].preview).toBe('/b.png')
    expect(index).toBe(1)
  })

  // 不在正文容器里的图片 (例如页头头像) 只放大自己, 不带整页图片
  it('容器外或单张图时只带自己', () => {
    const solo = image('/solo.png')
    document.body.append(solo)

    const { imageZoom, handleContentClick } = useContentImageZoom()
    const show = vi.fn()
    imageZoom.value = { show }

    handleContentClick({ target: solo })

    const [, , gallery, index] = show.mock.calls[0]
    expect(gallery).toHaveLength(1)
    expect(gallery[0].src).toBe('/solo.png')
    expect(index).toBe(0)
  })
})
