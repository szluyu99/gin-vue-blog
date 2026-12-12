import { describe, expect, it } from 'vitest'

import { keepChildVisible } from './scroll-child'

function fakeBox(top, bottom) {
  return { top, bottom }
}

function fakeContainer({ top, bottom, scrollHeight = 600, clientHeight = 200, scrollTop = 0 }) {
  return {
    scrollHeight,
    clientHeight,
    scrollTop,
    getBoundingClientRect: () => fakeBox(top, bottom),
  }
}

function fakeChild(top, bottom) {
  return { getBoundingClientRect: () => fakeBox(top, bottom) }
}

describe('把子元素滚进可见区域', () => {
  it('容器本身不滚动时什么都不做', () => {
    const container = fakeContainer({ top: 0, bottom: 200, scrollHeight: 200, clientHeight: 200 })
    const child = fakeChild(300, 320)

    expect(keepChildVisible(container, child)).toBe(false)
    expect(container.scrollTop).toBe(0)
  })

  it('子元素已经可见时不打扰', () => {
    const container = fakeContainer({ top: 100, bottom: 300 })
    const child = fakeChild(150, 180)

    expect(keepChildVisible(container, child)).toBe(false)
    expect(container.scrollTop).toBe(0)
  })

  it('子元素在可视区下方时往下滚, 留出底部间距', () => {
    const container = fakeContainer({ top: 100, bottom: 300 })
    const child = fakeChild(250, 320)

    expect(keepChildVisible(container, child, 8)).toBe(true)
    // 底边超出 20px, 再留 8px
    expect(container.scrollTop).toBe(28)
  })

  it('子元素在可视区上方时往回滚, 留出顶部间距', () => {
    const container = fakeContainer({ top: 100, bottom: 300, scrollTop: 50 })
    const child = fakeChild(90, 120)

    expect(keepChildVisible(container, child, 8)).toBe(true)
    expect(container.scrollTop).toBe(32)
  })
})
