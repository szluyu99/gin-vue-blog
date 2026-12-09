import { afterEach, describe, expect, it } from 'vitest'

import { lockBodyScroll, unlockBodyScroll } from './body-scroll-lock'

afterEach(() => {
  document.body.style.overflow = ''
})

describe('body 滚动锁', () => {
  it('多个浮层只记一次原始值, 全部关闭后才还原', () => {
    document.body.style.overflow = 'scroll'

    lockBodyScroll()
    lockBodyScroll()
    expect(document.body.style.overflow).toBe('hidden')

    unlockBodyScroll()
    expect(document.body.style.overflow).toBe('hidden')

    unlockBodyScroll()
    expect(document.body.style.overflow).toBe('scroll')
  })

  it('多余的解锁是空操作, 不会把别人的锁解掉', () => {
    document.body.style.overflow = 'auto'

    unlockBodyScroll()
    expect(document.body.style.overflow).toBe('auto')

    lockBodyScroll()
    unlockBodyScroll()
    unlockBodyScroll()
    expect(document.body.style.overflow).toBe('auto')
  })
})
