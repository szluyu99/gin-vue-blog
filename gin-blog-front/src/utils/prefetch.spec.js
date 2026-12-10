import { afterEach, describe, expect, it, vi } from 'vitest'

import { installPrefetch } from './prefetch'

const cleanups = []

function mountLink(attrs = {}) {
  const link = document.createElement('a')
  link.setAttribute('href', attrs.href ?? '/article/1')
  if (attrs.target)
    link.setAttribute('target', attrs.target)
  if (attrs.download)
    link.setAttribute('download', '')
  link.textContent = '链接'
  document.body.append(link)
  return link
}

function setup(resolveResult) {
  const router = { resolve: vi.fn(() => resolveResult) }
  cleanups.push(installPrefetch(router))
  return router
}

afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  document.body.innerHTML = ''
})

describe('站内链接预取', () => {
  it('悬停站内链接时取回目标路由的代码块, 重复悬停不重复加载', () => {
    const loader = vi.fn(() => Promise.resolve({}))
    const router = setup({ matched: [{ components: { default: loader } }] })
    const link = mountLink()

    link.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    expect(router.resolve).toHaveBeenCalledWith('/article/1')
    expect(loader).toHaveBeenCalledTimes(1)

    link.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('键盘聚焦也会预取, 外链和 in-page 锚点不预取', () => {
    const loader = vi.fn(() => Promise.resolve({}))
    const router = setup({ matched: [{ components: { default: loader } }] })
    mountLink().focus()

    const external = mountLink({ href: 'https://example.com/a' })
    external.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    const anchor = mountLink({ href: '#section' })
    anchor.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    const download = mountLink({ href: '/article/2', download: true })
    download.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    const newTab = mountLink({ href: '/article/3', target: '_blank' })
    newTab.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))

    expect(loader).toHaveBeenCalledTimes(1)
    expect(router.resolve).toHaveBeenCalledTimes(1)
  })

  // 静态演示站是 hash 路由, 链接是 "#/article/1", 不能把 # 后面的整段当路径解析
  it('hash 路由的链接按真实路径解析', () => {
    const loader = vi.fn(() => Promise.resolve({}))
    const router = setup({ matched: [{ components: { default: loader } }] })
    const link = mountLink({ href: '#/article/1' })

    link.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))

    expect(router.resolve).toHaveBeenCalledWith('/article/1')
    expect(loader).toHaveBeenCalledTimes(1)
  })

  // 省流量模式下不为悬停多下一份代码
  it('saveData 开启时不预取', () => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true })
    const loader = vi.fn(() => Promise.resolve({}))
    const router = setup({ matched: [{ components: { default: loader } }] })
    mountLink().dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))

    expect(router.resolve).not.toHaveBeenCalled()
    expect(loader).not.toHaveBeenCalled()
    delete navigator.connection
  })

  it('预取失败不影响后续流程', async () => {
    const loader = vi.fn(() => Promise.reject(new Error('chunk 404')))
    setup({ matched: [{ components: { default: loader } }] })
    mountLink().dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))

    // 失败被吞掉, 不产生未处理 rejection
    await Promise.resolve()
    expect(loader).toHaveBeenCalledTimes(1)
  })
})
