import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { copyText } from '@/utils/clipboard'

import TalkDetail from './detail.vue'

vi.mock('@/api', () => ({
  default: {
    getTalk: vi.fn(),
    getComments: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
  },
}))

vi.mock('@/utils/clipboard', () => ({ copyText: vi.fn() }))

const replace = vi.fn()
const route = { params: { id: '7' } }
vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => route,
  useRouter: () => ({ replace }),
}))

function mountPage() {
  return mount(TalkDetail, {
    global: {
      stubs: {
        BannerPage: { props: ['loading'], template: '<div :data-loading="String(loading)"><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        Comment: { template: '<div class="comment-stub" />' },
      },
    },
  })
}

describe('说说详情页', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    replace.mockReset()
  })

  it('加载说说并渲染内容, 评论区 type 是 3', async () => {
    api.getTalk.mockResolvedValue({
      code: 0,
      data: { id: 7, content: '说说正文\n第二行', nickname: '博主', avatar: 'a.png', is_top: true, comment_count: 2, created_at: '2026-09-06T00:00:00Z' },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(api.getTalk).toHaveBeenCalledWith('7')
    expect(wrapper.text()).toContain('说说正文')
    expect(wrapper.find('.comment-stub').exists()).toBe(true)

    // 分享 / 搜索结果里要能看到内容, 而不是通用的「说说」
    expect(document.title).toContain('说说正文')
    const desc = document.head.querySelector('meta[name="description"]')
    expect(desc?.getAttribute('content')).toContain('说说正文')
    document.head.querySelector('meta[name="description"]')?.remove()
    document.title = ''
  })

  // 私密说说在后端就 404, 前端拿不到数据时跳回 404 页
  it('取不到说说时跳转 404', async () => {
    api.getTalk.mockRejectedValue({ code: 6002, message: '说说不存在或已设为私密' })
    mountPage()
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/404'))
  })

  it('网络错误、限流时留在原页, 不误跳 404', async () => {
    api.getTalk.mockRejectedValue({ code: 1211, message: '操作太频繁' })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    expect(replace).not.toHaveBeenCalled()
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('说说的内容没加载出来')
  })

  // 重试期间先清 loadError 会把失败提示换掉, 旧内容或空白先闪一下
  it('重试过程中保持失败提示和加载态', async () => {
    api.getTalk.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getTalk.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.loading).toBe(true)
    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('说说的内容没加载出来')
    expect(wrapper.text()).not.toContain('重新加载')
    // 重试在途时照样不能换成骨架屏
    expect(wrapper.find('[data-loading]').attributes('data-loading')).toBe('false')

    resolveRetry({
      code: 0,
      data: { id: 1, content: '重试后拿到的说说', nickname: '博主', created_at: '2026-09-01T00:00:00Z' },
    })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).toContain('重试后拿到的说说')
  })

  // 说说常被单独转发: 支持系统分享时走分享面板, 不支持时复制链接
  it('分享按钮优先用系统分享, 不支持时复制链接', async () => {
    api.getTalk.mockResolvedValue({
      code: 0,
      data: { id: 7, content: '说说正文', nickname: '博主', created_at: '2026-09-06T00:00:00Z' },
    })
    copyText.mockReset().mockResolvedValue()
    window.$message = { success: vi.fn(), info: vi.fn() }
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    const button = () => wrapper.find('button[aria-label="分享这条说说"]')
    // jsdom 没有系统分享, 退回复制
    await button().trigger('click')
    expect(copyText).toHaveBeenCalledWith(window.location.href)
    expect(window.$message.success).toHaveBeenCalledWith('链接已复制')

    // 有系统分享时交给浏览器, 不再复制
    const share = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { value: share, configurable: true })
    copyText.mockClear()
    await button().trigger('click')
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: window.location.href }))
    expect(copyText).not.toHaveBeenCalled()

    // 用户取消系统分享: 不弹提示, 也不退回复制
    share.mockRejectedValue(Object.assign(new Error('cancel'), { name: 'AbortError' }))
    copyText.mockClear()
    await button().trigger('click')
    expect(copyText).not.toHaveBeenCalled()
    expect(window.$message.info).not.toHaveBeenCalled()

    delete navigator.share
    delete window.$message
  })

  // 已经离开说说页: 晚到的成功响应不能改标题, 晚到的 6002 也不能把人跳到 404
  it('卸载后晚到的响应不再改 meta 或跳 404', async () => {
    let resolve
    api.getTalk.mockImplementationOnce(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getTalk).toHaveBeenCalled())

    wrapper.unmount()
    document.title = '别的页面'
    resolve({ code: 0, data: { id: 7, content: '已经离开的说说', created_at: '2026-09-06T00:00:00Z' } })
    await flushPromises()

    expect(document.title).toBe('别的页面')
    expect(replace).not.toHaveBeenCalled()

    let reject
    api.getTalk.mockImplementationOnce(() => new Promise((_, rj) => {
      reject = rj
    }))
    const wrapper2 = mountPage()
    await vi.waitFor(() => expect(api.getTalk).toHaveBeenCalledTimes(2))
    wrapper2.unmount()
    reject({ code: 6002 })
    await flushPromises()

    expect(replace).not.toHaveBeenCalled()
  })
})
