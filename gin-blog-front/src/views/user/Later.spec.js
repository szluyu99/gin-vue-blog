import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'
import { clearReadLater, toggleReadLater } from '@/composables/useReadLater'
import { copyText } from '@/utils/clipboard'
import { clearPosition, savePosition } from '@/utils/readingProgress'

import Later from './Later.vue'

vi.mock('@/utils/clipboard', () => ({ copyText: vi.fn() }))

function mountPage() {
  return mount(Later, {
    global: {
      stubs: {
        BannerPage: { props: ['title'], template: '<div><h1>{{ title }}</h1><slot /></div>' },
        UEmpty: { props: ['title'], template: '<div data-empty>{{ title }}</div>' },
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  })
}

describe('稍后读页面', () => {
  beforeEach(() => {
    clearReadLater()
    clearReadHistory()
  })

  it('列出保存在浏览器里的文章和加入时间', () => {
    toggleReadLater({ id: 1, title: '第一篇', img: '/a.png' })
    toggleReadLater({ id: 2, title: '第二篇' })

    const wrapper = mountPage()
    expect(wrapper.text()).toContain('2 篇，只保存在当前浏览器')
    expect(wrapper.text()).toContain('第一篇')
    expect(wrapper.text()).toContain('第二篇')
    // 按日期分组, 刚加入的都在「今天」
    expect(wrapper.text()).toContain('今天')
    expect(wrapper.find('a[href="/article/1"]').exists()).toBe(true)
  })

  it('点右侧的 × 移出, 清空后显示空状态', async () => {
    toggleReadLater({ id: 1, title: '第一篇' })
    const wrapper = mountPage()

    await wrapper.find('button[aria-label="移出稍后读：第一篇"]').trigger('click')
    expect(wrapper.text()).not.toContain('第一篇')
    expect(wrapper.find('[data-empty]').text()).toContain('还没有稍后读的文章')
  })

  it('没有内容时直接给空状态', () => {
    const wrapper = mountPage()
    expect(wrapper.find('[data-empty]').text()).toContain('还没有稍后读的文章')
  })

  // 列表最多几十篇, 按标题搜一下比翻日期分组快; 换标签时搜索词不能带过去
  it('按标题搜索当前列表, 没有匹配时给出提示', async () => {
    toggleReadLater({ id: 1, title: '第一篇' })
    toggleReadLater({ id: 2, title: '第二篇' })
    recordReadHistory({ id: 5, title: '历史文章' })
    const wrapper = mountPage()

    const input = wrapper.find('input[type="search"]')
    await input.setValue('第二')
    expect(wrapper.text()).toContain('第二篇')
    expect(wrapper.text()).not.toContain('第一篇')
    expect(wrapper.text()).toContain('1 篇匹配，共 2 篇')

    await input.setValue('不存在')
    expect(wrapper.text()).toContain('没有标题包含「不存在」的文章')
    expect(wrapper.find('[data-empty]').exists()).toBe(false)

    // 清除搜索后两篇都回来
    await wrapper.findAll('button').find(b => b.text().includes('清除搜索')).trigger('click')
    expect(wrapper.text()).toContain('第一篇')
    expect(wrapper.text()).toContain('第二篇')

    // 带着搜索词切标签, 搜索词会被清掉
    await input.setValue('第一')
    await wrapper.find('[data-tab="history"]').trigger('click')
    expect(wrapper.find('input[type="search"]').element.value).toBe('')
  })

  // 误点开的一篇可以从历史里单独删掉, 不用清空全部
  it('最近阅读可以删掉单条', async () => {
    recordReadHistory({ id: 3, title: '读过的文章' })
    recordReadHistory({ id: 4, title: '另一篇' })
    const wrapper = mountPage()
    await wrapper.find('[data-tab="history"]').trigger('click')

    await wrapper.find('button[aria-label="删除阅读记录：另一篇"]').trigger('click')
    expect(wrapper.text()).not.toContain('另一篇')
    expect(wrapper.text()).toContain('读过的文章')
  })

  // 清单只在本地, 导出成 Markdown 链接方便贴到笔记或发给朋友
  it('把当前清单复制为 Markdown 链接', async () => {
    copyText.mockReset().mockResolvedValue()
    window.$message = { success: vi.fn(), info: vi.fn() }
    toggleReadLater({ id: 1, title: '第一篇' })
    toggleReadLater({ id: 2, title: '第二篇' })
    const wrapper = mountPage()

    await wrapper.findAll('button').find(b => b.text().includes('复制清单')).trigger('click')

    const origin = window.location.origin
    expect(copyText).toHaveBeenCalledWith(
      `- [第二篇](${origin}/article/2)\n- [第一篇](${origin}/article/1)`,
    )
    expect(window.$message.success).toHaveBeenCalledWith('已复制 2 篇的 Markdown 清单')
    delete window.$message
  })

  // 稍后读攒多了想一次清掉, 不用一条条点 ×
  it('可以一次移出全部稍后读', async () => {
    toggleReadLater({ id: 1, title: '第一篇' })
    toggleReadLater({ id: 2, title: '第二篇' })
    window.$message = { success: vi.fn() }
    const wrapper = mountPage()

    await wrapper.findAll('button').find(b => b.text().includes('全部移出')).trigger('click')

    expect(wrapper.find('[data-empty]').text()).toContain('还没有稍后读的文章')
    expect(window.$message.success).toHaveBeenCalledWith('已清空稍后读')
    delete window.$message
  })

  // 半途读过的文章在列表里直接看到读到哪了
  it('读过一部分的文章显示阅读进度', async () => {
    recordReadHistory({ id: 3, title: '读过的文章' })
    recordReadHistory({ id: 4, title: '读完的文章' })
    savePosition(3, 42)
    savePosition(4, 96)
    const wrapper = mountPage()
    await wrapper.find('[data-tab="history"]').trigger('click')

    expect(wrapper.text()).toContain('读到 42%')
    expect(wrapper.text()).not.toContain('读到 96%')
    clearPosition(3)
  })

  // 最近阅读是自动记录的, 和稍后读分开两个标签, 支持一键清空
  it('切到最近阅读显示自动记录的文章, 可以清空', async () => {
    recordReadHistory({ id: 3, title: '读过的文章' })
    const wrapper = mountPage()

    await wrapper.find('[data-tab="history"]').trigger('click')
    expect(wrapper.text()).toContain('读过的文章')
    expect(wrapper.text()).toContain('读过')

    window.$message = { success: vi.fn() }
    const clear = wrapper.findAll('button').find(b => b.text().includes('清空历史'))
    await clear.trigger('click')
    expect(wrapper.find('[data-empty]').text()).toContain('还没有阅读记录')
    expect(window.$message.success).toHaveBeenCalledWith('已清空阅读历史')
    delete window.$message
  })
})
