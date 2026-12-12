import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import api from '@/api'
import { copyText } from '@/utils/clipboard'

import AlbumPage from './index.vue'

vi.mock('@/utils/clipboard', () => ({ copyText: vi.fn() }))

const routeState = reactive({ query: {}, params: {}, meta: {} })
const replace = vi.fn()
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => ({ replace, push: vi.fn() }),
}))

vi.mock('@/api', () => ({
  default: { getAlbum: vi.fn(), getAlbumCollections: vi.fn() },
}))

function mountPage(attachTo = undefined) {
  return mount(AlbumPage, {
    attachTo,
    global: {
      stubs: { BannerPage: { template: '<div><slot /></div>' } },
    },
  })
}

function photo(id, caption = `照片 ${id}`) {
  return {
    id,
    url: `public/uploaded/${id}.png`,
    caption,
    created_at: '2026-12-01T10:00:00.000Z',
  }
}

function page(list, total = list.length) {
  return {
    code: 0,
    data: { page_data: list, total, page_num: 1, page_size: 12 },
  }
}

describe('相册页', () => {
  beforeEach(() => {
    routeState.query = {}
    routeState.meta = { title: '相册', description: '相册里收着博主挑出来的照片', robots: 'noindex' }
    replace.mockReset()
    document.head.innerHTML = '<title>旧标题</title>'
    api.getAlbum.mockReset().mockResolvedValue(page([photo(1), photo(2)]))
    api.getAlbumCollections.mockReset().mockResolvedValue({ code: 0, data: [] })
    window.scrollTo = vi.fn()
  })

  it('拉取照片并按说明渲染网格', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))

    expect(api.getAlbum).toHaveBeenCalledWith({ page_num: 1, page_size: 12 })
    expect(wrapper.text()).toContain('照片 1')
    expect(wrapper.findAll('[data-photo-thumb]')).toHaveLength(2)
  })

  // 分享 / 收藏某个合集时, 标题和分享卡片要跟着合集走, 别都叫「相册」
  it('打开合集时标题、分享图和 noindex 跟着合集走', async () => {
    routeState.query = { collection: '3' }
    api.getAlbumCollections.mockResolvedValue({ code: 0, data: [{ id: 3, name: '旅行', count: 2 }] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await vi.waitFor(() => expect(document.title).toBe('相册 - 旅行'))

    const meta = (attr, key) => document.head.querySelector(`meta[${attr}="${key}"]`)?.getAttribute('content')
    expect(meta('name', 'description')).toBe('旅行 合集里的照片')
    // 照片页本来就不该被收录, 改 meta 不能把 noindex 弄丢
    expect(meta('name', 'robots')).toBe('noindex')
    expect(meta('property', 'og:image')).toContain('/api/thumb?name=1.png&w=1280')

    // 切回「全部」恢复通用标题
    wrapper.vm.selectCollection(0)
    await vi.waitFor(() => expect(document.title).toBe('相册'))
  })

  // 没有照片时给空状态, 不能只剩一片空白
  it('没有照片时给出空状态', async () => {
    api.getAlbum.mockResolvedValue(page([]))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(wrapper.text()).toContain('还没有照片')
  })

  // 失败和「真的没有照片」要分开, 并且能重试
  it('接口失败时显示重试, 重试成功后恢复', async () => {
    api.getAlbum.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))
    expect(wrapper.text()).toContain('相册没加载出来')
    expect(wrapper.text()).not.toContain('还没有照片')

    api.getAlbum.mockResolvedValue(page([photo(3)]))
    await wrapper.vm.getAlbum()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.vm.photos).toHaveLength(1)
  })

  // 超过一页时出现分页器, 翻页请求新页码并写回地址
  it('超过一页时分页, 翻页请求对应页码', async () => {
    const many = Array.from({ length: 12 }, (_, i) => photo(i + 1))
    api.getAlbum.mockResolvedValue(page(many, 13))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(12))
    expect(wrapper.vm.pageCount).toBe(2)

    const next = wrapper.findAll('button').find(b => b.text() === '2')
    await next.trigger('click')
    await vi.waitFor(() => expect(api.getAlbum).toHaveBeenLastCalledWith(
      expect.objectContaining({ page_num: 2 }),
    ))
    expect(replace).toHaveBeenCalledWith({ query: expect.objectContaining({ page: '2' }) })
  })

  // 手改地址到超出总页数时回到最后一页, 不停在空页
  it('页码越界时收回到最后一页', async () => {
    routeState.query = { page: '9' }
    api.getAlbum.mockResolvedValue(page([photo(1)], 13))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.current).toBe(2))
    expect(api.getAlbum).toHaveBeenLastCalledWith(expect.objectContaining({ page_num: 2 }))
  })

  // 回顾旧照片时想看到日期, 不用回列表猜
  it('大图里显示照片日期', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    await flushPromises()

    expect(document.querySelector('[role="dialog"]').textContent).toContain('2026-12-01')
    wrapper.unmount()
  })

  // 不知道从哪张看起时随机抽一张
  it('可以随机打开一张照片', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))

    await wrapper.findAll('button').find(b => b.text().includes('随机一张')).trigger('click')
    await flushPromises()

    expect(wrapper.vm.viewerIndex).toBe(0)
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    random.mockRestore()
    wrapper.unmount()
  })

  // 点缩略图打开大图, 方向键循环切换, Esc 关闭
  it('大图可以左右切换并关闭', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))

    await wrapper.findAll('button')[0].trigger('click')
    expect(wrapper.vm.viewerIndex).toBe(0)
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.body.textContent).toContain('1 / 2')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await flushPromises()
    expect(wrapper.vm.viewerIndex).toBe(1)

    // 最后一张再往右回到第一张
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await flushPromises()
    expect(wrapper.vm.viewerIndex).toBe(0)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(wrapper.vm.viewerIndex).toBe(-1)
    expect(document.body.style.overflow).toBe('')
  })

  // 弹层里给的是 1600 宽缩略图, 想看细节 / 保存要能打开原图
  it('大图里能打开原图, 切换照片后链接跟着变', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    await flushPromises()

    const link = () => document.querySelector('[role="dialog"] a[aria-label="在新窗口查看原图"]')
    expect(link()).not.toBeNull()
    expect(link().getAttribute('href')).toBe('/public/uploaded/1.png')
    expect(link().getAttribute('target')).toBe('_blank')
    expect(link().getAttribute('rel')).toContain('noopener')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await flushPromises()
    expect(link().getAttribute('href')).toBe('/public/uploaded/2.png')

    wrapper.unmount()
  })

  // 手机左右滑动切换大图; 滑动松手补发的 click 不能把刚翻到的大图关掉
  it('触屏左右滑动切换大图, 滑动后的点击不误关闭', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    expect(wrapper.vm.viewerIndex).toBe(0)

    const dialog = document.querySelector('[role="dialog"]')
    const pointer = (type, clientX, clientY) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY })
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
      dialog.dispatchEvent(event)
    }

    // 左滑看下一张, 右滑回上一张
    pointer('pointerdown', 300, 200)
    pointer('pointerup', 100, 210)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.viewerIndex).toBe(1)

    pointer('pointerdown', 100, 200)
    pointer('pointerup', 300, 190)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.viewerIndex).toBe(0)

    // 滑动后浏览器补的 click 落在遮罩上, 不能关闭
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.viewerIndex).toBe(0)

    // 纵向滑动或移动太小都不切图
    pointer('pointerdown', 200, 300)
    pointer('pointerup', 120, 100)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.viewerIndex).toBe(0)

    // 普通点击遮罩仍然关闭
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.viewerIndex).toBe(-1)
  })

  // 手机看相册大图: 双指 / 双击 / 按钮放大, 放大后平移, 切图复位
  it('大图支持缩放与平移', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    await flushPromises()

    const dialog = document.querySelector('[role="dialog"]')
    const img = dialog.querySelector('img')
    const pointer = (type, id, clientX, clientY) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY })
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
      Object.defineProperty(event, 'pointerId', { value: id })
      dialog.dispatchEvent(event)
    }

    // 双指从 100px 拉到 200px
    pointer('pointerdown', 1, 150, 100)
    pointer('pointerdown', 2, 250, 100)
    pointer('pointermove', 1, 100, 100)
    pointer('pointermove', 2, 300, 100)
    pointer('pointerup', 2, 300, 100)
    pointer('pointerup', 1, 100, 100)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(2)')

    // 放大后单指拖动平移, 不触发下滑关闭
    pointer('pointerdown', 3, 200, 200)
    pointer('pointermove', 3, 240, 260)
    pointer('pointerup', 3, 240, 260)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('translate3d(40px, 60px')
    expect(wrapper.vm.viewerIndex).toBe(0)

    // 右上角按钮还原
    dialog.querySelector('button[aria-label="还原图片大小"]').click()
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')

    // 双击放大
    pointer('pointerdown', 4, 200, 200)
    pointer('pointerup', 4, 200, 200)
    pointer('pointerdown', 5, 200, 200)
    pointer('pointerup', 5, 200, 200)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(2)')

    // 切到下一张时复位
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await flushPromises()
    expect(document.querySelector('[role="dialog"] img').style.transform).toBe('')
    wrapper.unmount()
  })

  // 桌面没有捏合, 页面又锁了滚动: 相册大图同样用滚轮缩放
  it('大图支持滚轮缩放', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    await flushPromises()

    const dialog = document.querySelector('[role="dialog"]')
    const img = dialog.querySelector('img')
    const wheel = (deltaY) => {
      dialog.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
    }

    wheel(-100)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(1.2)')
    expect(dialog.textContent).toContain('120%')

    wheel(-100)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(1.4)')

    for (let i = 0; i < 4; i++) {
      wheel(100)
    }
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')
    expect(dialog.textContent).not.toContain('100%')
    wrapper.unmount()
  })

  // 打开大图时预取前后两张原图, 左右切换少一次等待
  it('打开大图时预取相邻照片', async () => {
    const sources = []
    const OriginalImage = window.Image
    window.Image = class {
      get src() {
        return this.currentSrc
      }

      set src(value) {
        this.currentSrc = value
        sources.push(value)
      }
    }

    api.getAlbum.mockResolvedValue(page([photo(1), photo(2), photo(3)]))
    let wrapper
    try {
      wrapper = mountPage()
      await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(3))
      await wrapper.findAll('button')[0].trigger('click')
      await wrapper.vm.$nextTick()

      // 第一张的前后是第三张和第二张, 各预取一次
      expect(sources).toHaveLength(2)
      expect(new Set(sources).size).toBe(2)
      expect(sources.join(' ')).toContain('2.png')
      expect(sources.join(' ')).toContain('3.png')
    }
    finally {
      // 大图是 Teleport 到 body 的, 不卸载会留给后面的用例
      wrapper?.unmount()
      window.Image = OriginalImage
    }
  })

  // 触屏向下拖动关闭大图; 小幅拖动跟手移动后弹回
  it('触屏向下拖动关闭大图', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')

    const dialog = document.querySelector('[role="dialog"]')
    const img = dialog.querySelector('img')
    const pointer = (type, clientX, clientY) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY })
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
      dialog.dispatchEvent(event)
    }

    // 小幅拖动: 图片跟手, 松手弹回, 不关闭
    pointer('pointerdown', 100, 100)
    pointer('pointermove', 100, 160)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('translateY(60px)')
    pointer('pointerup', 100, 160)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.viewerIndex).toBe(0)
    expect(img.style.transform).toBe('')

    // 向下拖过 110px 关闭
    pointer('pointerdown', 100, 100)
    pointer('pointermove', 100, 200)
    pointer('pointermove', 100, 260)
    pointer('pointerup', 100, 260)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.viewerIndex).toBe(-1)
  })

  // 回归: 打开大图后焦点还在背后页面的缩略图上, 键盘用户看不到弹层,
  // Tab 也只会继续走背后的链接
  it('打开大图时焦点进入弹层, Tab 循环, 关闭后还给缩略图', async () => {
    // 焦点断言需要元素真的在文档里, 默认挂载的 wrapper 是游离节点
    const host = document.createElement('div')
    document.body.appendChild(host)
    const wrapper = mountPage(host)
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))

    const thumb = wrapper.findAll('button')[0]
    thumb.element.focus()
    await thumb.trigger('click')
    await flushPromises()

    const close = document.querySelector('[aria-label="关闭"]')
    expect(document.activeElement).toBe(close)

    // 关闭是弹层里第一个, Shift+Tab 绕到最后一个「下一张」; 再 Tab 回到关闭
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }))
    expect(document.activeElement?.getAttribute('aria-label')).toBe('下一张')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    expect(document.activeElement?.getAttribute('aria-label')).toBe('关闭')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(document.activeElement).toBe(thumb.element)

    wrapper.unmount()
    host.remove()
  })

  // 合集: 只显示有照片的合集, 点合集按 collection_id 重新拉取并把筛选写进地址
  it('按合集筛选照片', async () => {
    api.getAlbumCollections.mockResolvedValue({
      code: 0,
      data: [
        { id: 3, name: '旅行', count: 2, sort: 0, cover_url: 'public/uploaded/cover.png' },
        { id: 4, name: '空合集', count: 0, sort: 1 },
      ],
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))

    expect(wrapper.text()).toContain('旅行')
    expect(wrapper.text()).not.toContain('空合集')

    api.getAlbum.mockResolvedValue(page([photo(7, '海边')], 1))
    await wrapper.findAll('button').find(b => b.text().includes('旅行')).trigger('click')

    await vi.waitFor(() => expect(api.getAlbum).toHaveBeenLastCalledWith(
      expect.objectContaining({ collection_id: 3, page_num: 1 }),
    ))
    expect(replace).toHaveBeenCalledWith({ query: expect.objectContaining({ collection: '3' }) })
    expect(wrapper.text()).toContain('海边')
  })

  // 慢网络下切合集: 旧合集的照片要先清掉, 不能挂着不动的图让人误以为筛选没生效
  it('切合集时清空旧照片, 新数据回来前显示加载中', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))

    let resolvePage
    const pending = new Promise((resolve) => {
      resolvePage = resolve
    })
    api.getAlbum.mockReturnValueOnce(pending)
    wrapper.vm.selectCollection(3)
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.photos).toHaveLength(0)
    expect(wrapper.vm.loading).toBe(true)

    resolvePage(page([photo(7)], 1))
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(1))
  })

  // 分享 / 刷新后地址里还带着合集, 打开时要停在同一个合集
  it('地址里的合集 id 在打开时生效', async () => {
    routeState.query = { collection: '3' }
    api.getAlbumCollections.mockResolvedValue({
      code: 0,
      data: [{ id: 3, name: '旅行', count: 1, sort: 0 }],
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getAlbum).toHaveBeenCalled())

    expect(wrapper.vm.collection).toBe(3)
    expect(api.getAlbum).toHaveBeenLastCalledWith(expect.objectContaining({ collection_id: 3 }))
  })

  // 全部视图先显示合集卡片, 封面取合集里排最前的一张
  it('全部视图显示合集封面卡片, 点卡片进入合集', async () => {
    api.getAlbumCollections.mockResolvedValue({
      code: 0,
      data: [{ id: 3, name: '旅行', count: 2, sort: 0, cover_url: 'public/uploaded/cover.png' }],
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))

    const card = wrapper.find('[data-collection-card]')
    expect(card.exists()).toBe(true)
    expect(card.find('img').attributes('src')).toContain('cover.png')
    expect(card.text()).toContain('旅行')
    expect(card.text()).toContain('2 张')

    await card.trigger('click')
    await vi.waitFor(() => expect(api.getAlbum).toHaveBeenLastCalledWith(
      expect.objectContaining({ collection_id: 3 }),
    ))
  })
  // 键盘也能调大小: + / = 放大, - / _ 缩小, 缩回 1 倍自动还原
  it('大图支持键盘缩放', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    await flushPromises()

    const dialog = document.querySelector('[role="dialog"]')
    const img = dialog.querySelector('img')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(1.2)')
    expect(dialog.textContent).toContain('120%')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '=' }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(1.4)')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '_' }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')
    expect(dialog.textContent).not.toContain('100%')
    wrapper.unmount()
  })
  // 看中一张照片时复制完整地址, 不用先打开「原图」再从地址栏拷
  it('大图可以复制图片链接', async () => {
    copyText.mockReset().mockResolvedValue()
    window.$message = { success: vi.fn(), info: vi.fn() }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    await flushPromises()

    document.querySelector('[role="dialog"] button[aria-label="复制图片链接"]').click()
    await flushPromises()

    expect(copyText).toHaveBeenCalledWith(`${window.location.origin}/public/uploaded/1.png`)
    expect(window.$message.success).toHaveBeenCalledWith('图片链接已复制')
    delete window.$message
    wrapper.unmount()
  })

  // 手机支持系统分享面板时, 直接把这张照片发给别人
  it('大图可以调起系统分享', async () => {
    const share = vi.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'share', { configurable: true, value: share })
    try {
      const wrapper = mountPage()
      await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
      await wrapper.findAll('button')[0].trigger('click')
      await flushPromises()

      document.querySelector('[role="dialog"] button[aria-label="分享照片"]').click()
      await flushPromises()

      expect(share).toHaveBeenCalledWith(expect.objectContaining({
        url: `${window.location.origin}/public/uploaded/1.png`,
      }))
      wrapper.unmount()
    }
    finally {
      delete navigator.share
    }
  })

  // 分享面板失败时退回复制链接, 用户仍有办法把图发出去
  it('系统分享失败时退回复制链接', async () => {
    const share = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'share', { configurable: true, value: share })
    copyText.mockReset().mockResolvedValue()
    window.$message = { success: vi.fn(), info: vi.fn() }
    try {
      const wrapper = mountPage()
      await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
      await wrapper.findAll('button')[0].trigger('click')
      await flushPromises()

      document.querySelector('[role="dialog"] button[aria-label="分享照片"]').click()
      await flushPromises()

      expect(copyText).toHaveBeenCalledWith(`${window.location.origin}/public/uploaded/1.png`)
      wrapper.unmount()
    }
    finally {
      delete navigator.share
      delete window.$message
    }
  })

  // 桌面滚轮缩放后, 鼠标按住照片拖动也要能看边缘; 没放大时拖动不生效
  it('大图放大后可以用鼠标拖动平移', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    await flushPromises()

    const dialog = document.querySelector('[role="dialog"]')
    const img = dialog.querySelector('img')
    dialog.querySelector('button[aria-label="放大图片"]').click()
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

    dialog.querySelector('button[aria-label="还原图片大小"]').click()
    await wrapper.vm.$nextTick()
    mouse('pointerdown', 200, 200)
    mouse('pointermove', 260, 260)
    mouse('pointerup', 260, 260)
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')
    wrapper.unmount()
  })

  // 桌面也沿用双击放大的直觉, 和手机双击一致
  it('大图鼠标双击放大和还原', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    await flushPromises()

    const img = document.querySelector('[role="dialog"] img')
    img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toContain('scale(2)')

    img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(img.style.transform).toBe('')
    wrapper.unmount()
  })

  // 系统开了减少动效时, 缩放不该再滑一下
  it('减少动效下大图缩放不做动画过渡', async () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation(query => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.photos).toHaveLength(2))
    await wrapper.findAll('button')[0].trigger('click')
    await flushPromises()

    document.querySelector('[role="dialog"] button[aria-label="放大图片"]').click()
    await wrapper.vm.$nextTick()
    expect(document.querySelector('[role="dialog"] img').style.transition).toBe('none')
    wrapper.unmount()
    vi.unstubAllGlobals()
  })
})
