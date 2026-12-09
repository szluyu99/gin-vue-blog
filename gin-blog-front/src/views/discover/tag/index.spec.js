import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import TagPage from './index.vue'

vi.mock('@/api', () => ({
  default: { getTags: vi.fn() },
}))

const tags = [
  { id: 1, name: 'Go', article_count: 10 },
  { id: 2, name: 'Vue', article_count: 2 },
]

function mountPage() {
  return mount(TagPage, {
    global: { stubs: { BannerPage: { template: '<div><slot /></div>' }, RouterLink: { template: '<a><slot /></a>' } } },
  })
}

describe('标签列表', () => {
  beforeEach(() => {
    api.getTags.mockReset().mockResolvedValue({ code: 0, data: tags })
  })

  it('渲染标签与数量', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.tagList).toHaveLength(2))

    expect(wrapper.text()).toContain('共 2 个标签')
    expect(wrapper.text()).toContain('Go')
    // 数量以前只写在 title 提示里, 触屏和键盘用户都看不到
    const go = wrapper.findAll('a')[0]
    expect(go.findAll('span')[1].text()).toBe('10')
    expect(go.classes()).toEqual(expect.arrayContaining(['rounded-full', 'bg-surface-soft']))
  })

  // 回归: 以前 loading 只在 then 里复位, 请求失败页面永远停在加载态
  it('接口失败时 loading 复位', async () => {
    api.getTags.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.tagList).toEqual([])
  })

  // 曾经是 15~30px 纯随机, 标签云"字越大越热门"的语义完全没了
  it('字号按文章数映射, 最多的最大, 最少的最小', async () => {
    api.getTags.mockResolvedValue({ code: 0, data: [...tags, { id: 3, name: 'Gin', article_count: 6 }] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.tagList).toHaveLength(3))

    const [go, vue, gin] = wrapper.vm.tagList
    expect(wrapper.vm.fontSize(go)).toBe(30) // 10 篇, 最多
    expect(wrapper.vm.fontSize(vue)).toBe(15) // 2 篇, 最少
    // 6 篇落在中间: 15 + 15 * (6-2)/(10-2) = 22.5 → 23
    expect(wrapper.vm.fontSize(gin)).toBe(23)
  })

  it('文章数都一样时取中间字号, 而不是全部顶到最大', async () => {
    api.getTags.mockResolvedValue({ code: 0, data: [
      { id: 1, name: 'Go', article_count: 3 },
      { id: 2, name: 'Vue', article_count: 3 },
    ] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.tagList).toHaveLength(2))

    expect(wrapper.vm.fontSize(wrapper.vm.tagList[0])).toBe(23)
  })

  it('缺 article_count 时按 0 处理, 不产生 NaN', async () => {
    api.getTags.mockResolvedValue({ code: 0, data: [{ id: 1, name: 'Go' }, { id: 2, name: 'Vue', article_count: 4 }] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.tagList).toHaveLength(2))

    expect(wrapper.vm.fontSize(wrapper.vm.tagList[0])).toBe(15)
    expect(wrapper.vm.fontSize(wrapper.vm.tagList[1])).toBe(30)
  })

  it('没有标签时给出空状态提示', async () => {
    api.getTags.mockResolvedValue({ code: 0, data: [] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('共 0 个标签')
    expect(wrapper.text()).toContain('还没有标签')
  })

  // 原来是 `#${Math.floor(Math.random() * 16777215).toString(16)}`,
  // 约 6% 概率生成不足 6 位的无效色值, 而且每次进页面颜色都变
  it('颜色取自色板(八色轮转), 同一个标签颜色稳定', () => {
    const wrapper = mountPage()

    for (const tag of [{ id: 1 }, { id: 7 }, { id: 8 }, { id: 99 }]) {
      const c = wrapper.vm.color(tag)
      // 八格都是 --tag-1..8 变量, 浅色 / 深色两套色值由 themes.css 提供
      expect(c).toMatch(/^var\(--tag-[1-8]\)$/)
      expect(wrapper.vm.color(tag)).toBe(c)
    }
    // 按 id 取模, 色板长度 8
    expect(wrapper.vm.color({ id: 8 })).toBe(wrapper.vm.color({ id: 0 }))
  })

  // 回归: 接口失败原来也显示「还没有标签」
  it('接口失败显示加载失败而不是空列表', async () => {
    api.getTags.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(false))

    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('还没有标签')
  })

  // 重试时先清 loadError 会闪出「共 0 个标签 / 还没有标签」
  it('点重新加载的过程中保持失败提示, 不闪空标签', async () => {
    let resolveRetry
    api.getTags
      .mockRejectedValueOnce(new Error('boom'))
      .mockImplementationOnce(() => new Promise((r) => {
        resolveRetry = r
      }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))
    expect(wrapper.text()).toContain('加载失败')
    expect(wrapper.text()).not.toContain('共 0 个标签')
    expect(wrapper.text()).not.toContain('还没有标签')

    resolveRetry({ code: 0, data: tags })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).toContain('共 2 个标签')
  })
})
