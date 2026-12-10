import { describe, expect, it } from 'vitest'

import { vFadeImage } from './fade-image'

describe('v-fade-image', () => {
  it('缓存里已加载完成的图片直接显示', () => {
    const img = document.createElement('img')
    Object.defineProperty(img, 'complete', { value: true })
    Object.defineProperty(img, 'naturalWidth', { value: 10 })

    vFadeImage.mounted(img)

    expect(img.classList.contains('img-fade')).toBe(true)
    expect(img.classList.contains('img-fade-loaded')).toBe(true)
  })

  it('加载完成后淡入, 失败时也显示兜底图', () => {
    const img = document.createElement('img')
    Object.defineProperty(img, 'complete', { value: false })
    Object.defineProperty(img, 'naturalWidth', { value: 0 })
    vFadeImage.mounted(img)
    expect(img.classList.contains('img-fade-loaded')).toBe(false)

    img.dispatchEvent(new Event('load'))
    expect(img.classList.contains('img-fade-loaded')).toBe(true)

    const broken = document.createElement('img')
    Object.defineProperty(broken, 'complete', { value: false })
    Object.defineProperty(broken, 'naturalWidth', { value: 0 })
    vFadeImage.mounted(broken)
    broken.dispatchEvent(new Event('error'))
    expect(broken.classList.contains('img-fade-loaded')).toBe(true)
  })
})
