import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { copyText } from '@/utils/clipboard'

import ContentImageZoom from './ContentImageZoom.vue'

vi.mock('@/utils/clipboard', () => ({ copyText: vi.fn() }))

function dialog() {
  return document.body.querySelector('[role="dialog"]')
}

function mountZoom() {
  return mount(ContentImageZoom, { attachTo: document.body })
}

afterEach(() => {
  document.body.innerHTML = ''
  document.body.style.overflow = ''
})

describe('正文图片放大层', () => {
  it('打开后展示原图, 关闭按钮、Esc、点遮罩都能关闭', async () => {
    const wrapper = mountZoom()
    wrapper.vm.show('/public/uploaded/big.png', '架构图')
    await wrapper.vm.$nextTick()

    const panel = dialog()
    expect(panel).not.toBeNull()
    expect(panel.getAttribute('aria-modal')).toBe('true')
    const img = panel.querySelector('img')
    expect(img.getAttribute('src')).toBe('/public/uploaded/big.png')
    expect(img.getAttribute('alt')).toBe('架构图')

    // 点图片自己不关闭
    img.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(dialog()).not.toBeNull()

    // 点遮罩关闭
    panel.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(dialog()).toBeNull()

    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(dialog()).toBeNull()

    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()
    document.body.querySelector('button[aria-label="关闭大图"]').click()
    await wrapper.vm.$nextTick()
    expect(dialog()).toBeNull()
    wrapper.unmount()
  })

  // 弹层最多放大 3 倍, 看细节 / 保存时需要一个打开原图的出口
  it('工具栏可以新窗口打开原图, 切图时链接跟着变', async () => {
    const wrapper = mountZoom()
    const list = [
      { src: '/1.png', alt: '一' },
      { src: '/2.png', alt: '二' },
    ]
    wrapper.vm.show('/1.png', '一', list, 0)
    await wrapper.vm.$nextTick()

    let link = dialog().querySelector('a[aria-label="在新窗口查看原图"]')
    expect(link).not.toBeNull()
    expect(link.getAttribute('href')).toBe('/1.png')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')

    dialog().querySelector('button[aria-label="下一张"]').click()
    await wrapper.vm.$nextTick()
    link = dialog().querySelector('a[aria-label="在新窗口查看原图"]')
    expect(link.getAttribute('href')).toBe('/2.png')
    wrapper.unmount()
  })

  // 原图较大时先用正文里的缩略图顶上, 原图下载完再替换
  it('打开时先显示预览图, 原图加载后再替换', async () => {
    const OriginalImage = window.Image
    let preloader
    window.Image = class {
      get src() {
        return this.currentSrc
      }

      set src(value) {
        this.currentSrc = value
        preloader = this
      }
    }

    try {
      const wrapper = mountZoom()
      wrapper.vm.show('/public/uploaded/big.png', '架构图', [
        { src: '/public/uploaded/big.png', alt: '架构图', preview: '/api/thumb?name=big.png&w=1280' },
      ])
      await wrapper.vm.$nextTick()

      const img = dialog().querySelector('img')
      expect(img.getAttribute('src')).toBe('/api/thumb?name=big.png&w=1280')

      preloader.onload()
      await wrapper.vm.$nextTick()
      expect(img.getAttribute('src')).toBe('/public/uploaded/big.png')
      wrapper.unmount()
    }
    finally {
      window.Image = OriginalImage
    }
  })

  // 正文多图: 打开任意一张都能按方向键 / 按钮切换, 首尾循环
  it('多图时可以左右切换', async () => {
    const wrapper = mountZoom()
    const list = [
      { src: '/1.png', alt: '一' },
      { src: '/2.png', alt: '二' },
      { src: '/3.png', alt: '三' },
    ]
    wrapper.vm.show('/2.png', '二', list, 1)
    await wrapper.vm.$nextTick()

    const panel = dialog()
    expect(panel.textContent).toContain('2 / 3')
    expect(panel.querySelector('img').getAttribute('src')).toBe('/2.png')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await wrapper.vm.$nextTick()
    expect(panel.querySelector('img').getAttribute('src')).toBe('/3.png')

    // 最后一张再往右回到第一张
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await wrapper.vm.$nextTick()
    expect(panel.querySelector('img').getAttribute('src')).toBe('/1.png')

    // 按钮同样能切换
    panel.querySelector('button[aria-label="上一张"]').click()
    await wrapper.vm.$nextTick()
    expect(panel.querySelector('img').getAttribute('src')).toBe('/3.png')
    wrapper.unmount()
  })

  // 手机上左右滑动切图: 和相册大图一致, 滑完补发的 click 不能关掉大图
  it('多图时触屏左右滑动切换', async () => {
    const wrapper = mountZoom()
    const list = [
      { src: '/1.png', alt: '一' },
      { src: '/2.png', alt: '二' },
      { src: '/3.png', alt: '三' },
    ]
    wrapper.vm.show('/2.png', '二', list, 1)
    await wrapper.vm.$nextTick()

    const panel = dialog()
    const pointer = (type, clientX, clientY) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY })
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
      panel.dispatchEvent(event)
    }

    // 左滑看下一张
    pointer('pointerdown', 240, 100)
    pointer('pointermove', 160, 104)
    pointer('pointerup', 160, 104)
    await wrapper.vm.$nextTick()
    expect(panel.querySelector('img').getAttribute('src')).toBe('/3.png')

    // 右滑回到上一张
    pointer('pointerdown', 160, 100)
    pointer('pointermove', 240, 96)
    pointer('pointerup', 240, 96)
    await wrapper.vm.$nextTick()
    expect(panel.querySelector('img').getAttribute('src')).toBe('/2.png')

    // 滑动松手后补发的 click 落在遮罩上, 不能关闭
    panel.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(dialog()).not.toBeNull()
    wrapper.unmount()
  })

  // 手机上向下拖动超过阈值关闭; 小幅拖动弹回, 滑动后的 click 不提前关闭
  it('触屏向下拖动关闭大图', async () => {
    const wrapper = mountZoom()
    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()

    const panel = dialog()
    const img = panel.querySelector('img')
    const pointer = (type, clientX, clientY) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY })
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
      panel.dispatchEvent(event)
    }

    // 小幅拖动: 图片跟手移动, 松手弹回, 不关闭
    pointer('pointerdown', 100, 100)
    pointer('pointermove', 100, 160)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('translateY(60px)')
    pointer('pointerup', 100, 160)
    await wrapper.vm.$nextTick()
    expect(dialog()).not.toBeNull()
    expect(img.style.transform).toBe('')

    // 拖动松手后补发的 click 落在遮罩上, 不能关闭
    panel.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(dialog()).not.toBeNull()

    // 向下拖过 110px 松手关闭
    pointer('pointerdown', 100, 100)
    pointer('pointermove', 100, 150)
    pointer('pointermove', 100, 250)
    pointer('pointerup', 100, 250)
    await wrapper.vm.$nextTick()
    expect(dialog()).toBeNull()
    wrapper.unmount()
  })

  // 手机上看图表: 双指捏合 / 双击 / 右上角按钮都能放大, 放大后单指平移
  it('捏合、双击和按钮都能缩放, 放大后可以拖动平移', async () => {
    const wrapper = mountZoom()
    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()
    const panel = dialog()
    const img = panel.querySelector('img')

    const pointer = (type, id, clientX, clientY) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY })
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
      Object.defineProperty(event, 'pointerId', { value: id })
      panel.dispatchEvent(event)
    }

    // 双指从 100px 拉到 200px: 放大 2 倍
    pointer('pointerdown', 1, 150, 100)
    pointer('pointerdown', 2, 250, 100)
    pointer('pointermove', 1, 100, 100)
    pointer('pointermove', 2, 300, 100)
    pointer('pointerup', 2, 300, 100)
    pointer('pointerup', 1, 100, 100)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(2)')

    // 放大后单指拖动: 平移而不是下滑关闭
    pointer('pointerdown', 3, 200, 200)
    pointer('pointermove', 3, 240, 260)
    pointer('pointerup', 3, 240, 260)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('translate3d(40px, 60px')
    expect(dialog()).not.toBeNull()

    // 右上角按钮还原
    panel.querySelector('button[aria-label="还原图片大小"]').click()
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')

    // 双击放大
    pointer('pointerdown', 4, 200, 200)
    pointer('pointerup', 4, 200, 200)
    pointer('pointerdown', 5, 200, 200)
    pointer('pointerup', 5, 200, 200)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(2)')
    wrapper.unmount()
  })

  // 桌面没有捏合, 页面又锁了滚动: 滚轮上下调整大小, 缩回 1 倍自动还原
  it('滚轮可以放大和缩小', async () => {
    const wrapper = mountZoom()
    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()
    const panel = dialog()
    const img = panel.querySelector('img')
    const wheel = (deltaY) => {
      panel.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
    }

    wheel(-100)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(1.2)')
    // 工具栏显示当前缩放比例
    expect(panel.textContent).toContain('120%')

    wheel(-100)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(1.4)')

    for (let i = 0; i < 4; i++) {
      wheel(100)
    }
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')
    expect(panel.textContent).not.toContain('100%')
    wrapper.unmount()
  })

  it('切到下一张图时缩放还原', async () => {
    const wrapper = mountZoom()
    const list = [
      { src: '/1.png', alt: '一' },
      { src: '/2.png', alt: '二' },
    ]
    wrapper.vm.show('/1.png', '一', list, 0)
    await wrapper.vm.$nextTick()

    dialog().querySelector('button[aria-label="放大图片"]').click()
    await wrapper.vm.$nextTick()
    const img = dialog().querySelector('img')
    expect(img.style.transform).toContain('scale(2)')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await wrapper.vm.$nextTick()
    expect(dialog().querySelector('img').style.transform).toBe('')
    wrapper.unmount()
  })

  it('打开时锁滚动、焦点进层里, 关闭后还原焦点和滚动', async () => {
    document.body.style.overflow = 'scroll'
    const trigger = document.createElement('button')
    trigger.textContent = '打开'
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountZoom()
    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()

    expect(document.body.style.overflow).toBe('hidden')
    expect(document.activeElement).toBe(document.body.querySelector('button[aria-label="关闭大图"]'))

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()

    expect(document.body.style.overflow).toBe('scroll')
    expect(document.activeElement).toBe(trigger)
    wrapper.unmount()
  })

  it('没有地址时不打开', async () => {
    const wrapper = mountZoom()
    wrapper.vm.show('')
    await wrapper.vm.$nextTick()
    expect(dialog()).toBeNull()
    wrapper.unmount()
  })

  it('两个放大层同时打开时滚动锁按引用计数, 依次关闭后还原', async () => {
    document.body.style.overflow = 'scroll'
    const first = mountZoom()
    const second = mountZoom()

    first.vm.show('/a.png')
    second.vm.show('/b.png')
    await first.vm.$nextTick()
    await second.vm.$nextTick()
    expect(document.body.style.overflow).toBe('hidden')

    first.vm.close()
    await first.vm.$nextTick()
    expect(document.body.style.overflow).toBe('hidden')

    second.vm.close()
    await second.vm.$nextTick()
    expect(document.body.style.overflow).toBe('scroll')

    first.unmount()
    second.unmount()
  })
  // 键盘也能调大小: + / = 放大, - / _ 缩小, 缩回 1 倍自动还原
  it('键盘 +/- 可以缩放', async () => {
    const wrapper = mountZoom()
    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()
    const panel = dialog()
    const img = panel.querySelector('img')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(1.2)')
    expect(panel.textContent).toContain('120%')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: '=' }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(1.4)')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '_' }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')
    expect(panel.textContent).not.toContain('100%')
    wrapper.unmount()
  })
  // 想单独分享一张图时复制完整地址, 不用先去「原图」再拷地址栏
  it('工具栏可以复制图片链接', async () => {
    copyText.mockReset().mockResolvedValue()
    window.$message = { success: vi.fn(), info: vi.fn() }
    const wrapper = mountZoom()
    wrapper.vm.show('/public/uploaded/1.png', '一')
    await wrapper.vm.$nextTick()

    dialog().querySelector('button[aria-label="复制图片链接"]').click()
    await Promise.resolve()
    await Promise.resolve()

    expect(copyText).toHaveBeenCalledWith(`${window.location.origin}/public/uploaded/1.png`)
    expect(window.$message.success).toHaveBeenCalledWith('图片链接已复制')
    delete window.$message
    wrapper.unmount()
  })

  // 桌面滚轮缩放后, 鼠标按住图片拖动也要能看边缘; 没放大时拖动不生效
  it('放大后可以用鼠标拖动平移', async () => {
    const wrapper = mountZoom()
    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()
    const panel = dialog()
    const img = panel.querySelector('img')

    panel.querySelector('button[aria-label="放大图片"]').click()
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(2)')

    const mouse = (type, clientX, clientY) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY })
      Object.defineProperty(event, 'pointerType', { value: 'mouse' })
      img.dispatchEvent(event)
    }
    mouse('pointerdown', 200, 200)
    mouse('pointermove', 240, 260)
    mouse('pointerup', 240, 260)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('translate3d(40px, 60px')

    panel.querySelector('button[aria-label="还原图片大小"]').click()
    await wrapper.vm.$nextTick()
    mouse('pointerdown', 200, 200)
    mouse('pointermove', 260, 260)
    mouse('pointerup', 260, 260)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')
    wrapper.unmount()
  })

  // 桌面也沿用双击放大的直觉, 和手机双击一致
  it('鼠标双击图片放大和还原', async () => {
    const wrapper = mountZoom()
    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()
    const img = dialog().querySelector('img')

    img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(2)')

    img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')
    wrapper.unmount()
  })

  // 系统开了减少动效时, 缩放不该再滑一下
  it('减少动效下缩放不做动画过渡', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation(query => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))
    const wrapper = mountZoom()
    wrapper.vm.show('/a.png')
    await wrapper.vm.$nextTick()

    dialog().querySelector('button[aria-label="放大图片"]').click()
    await wrapper.vm.$nextTick()
    expect(dialog().querySelector('img').style.transition).toBe('none')
    wrapper.unmount()
    vi.unstubAllGlobals()
  })
})
