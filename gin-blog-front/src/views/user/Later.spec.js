import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { clearReadHistory, mergeReadHistory, readHistoryItems, recordReadHistory, setHistoryRecordingEnabled } from '@/composables/useReadHistory'
import { clearReadLater, readLaterItems, toggleReadLater } from '@/composables/useReadLater'
import { copyText } from '@/utils/clipboard'
import { clearPosition, loadPosition, savePosition } from '@/utils/readingProgress'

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
    setHistoryRecordingEnabled(true)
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

  // 两边的列表都只存本地, 顶部给一句汇总, 点进来先知道自己的阅读情况
  it('顶部汇总本地阅读情况', async () => {
    toggleReadLater({ id: 7, title: '稍后读的' })
    recordReadHistory({ id: 3, title: '读到一半' })
    savePosition(3, 42)
    recordReadHistory({ id: 4, title: '读完的' })
    savePosition(4, 96)
    const wrapper = mountPage()

    const stats = wrapper.find('[data-reading-stats]').text()
    expect(stats).toContain('最近读过 2 篇')
    expect(stats).toContain('读到一半 1 篇，平均 42%')
    expect(stats).toContain('稍后读 1 篇')
    clearPosition(3)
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

  // 阅读历史是自动记录的, 不想被记的时候可以暂停, 已有记录保留
  it('可以暂停自动记录阅读历史', async () => {
    window.$message = { success: vi.fn() }
    const wrapper = mountPage()
    await wrapper.find('[data-tab="history"]').trigger('click')
    expect(wrapper.find('[data-history-toggle]').text()).toContain('打开文章会自动记在这里')

    await wrapper.findAll('button').find(b => b.text().includes('暂停记录')).trigger('click')

    expect(wrapper.find('[data-history-toggle]').text()).toContain('阅读历史已暂停记录')
    expect(wrapper.find('[data-empty]').text()).toContain('阅读历史已暂停')
    expect(window.$message.success).toHaveBeenCalledWith('已暂停记录阅读历史')
    recordReadHistory({ id: 21, title: '暂停期间读的' })
    expect(readHistoryItems().value).toHaveLength(0)

    await wrapper.findAll('button').find(b => b.text().includes('继续记录')).trigger('click')
    recordReadHistory({ id: 22, title: '恢复后读的' })
    expect(readHistoryItems().value.map(item => item.id)).toEqual([22])
    expect(window.$message.success).toHaveBeenCalledWith('已恢复记录阅读历史')
    delete window.$message
  })

  // 很久以前点开的文章会一直留着; 有旧记录时给一个「清理 30 天前」的入口
  it('可以清理 30 天前的阅读记录', async () => {
    window.$message = { success: vi.fn() }
    mergeReadHistory([{ id: 31, title: '很久以前读的', at: Date.now() - 40 * 24 * 60 * 60 * 1000 }])
    recordReadHistory({ id: 32, title: '最近读的' })
    const wrapper = mountPage()
    await wrapper.find('[data-tab="history"]').trigger('click')

    const prune = wrapper.findAll('button').find(b => b.text().includes('清理 30 天前'))
    expect(prune.text()).toContain('1')
    await prune.trigger('click')

    expect(wrapper.text()).not.toContain('很久以前读的')
    expect(wrapper.text()).toContain('最近读的')
    expect(wrapper.findAll('button').some(b => b.text().includes('清理 30 天前'))).toBe(false)
    expect(window.$message.success).toHaveBeenCalledWith('已清理 1 篇 30 天前的记录')
    delete window.$message
  })

  // 本地数据换浏览器就没了, 给 JSON 备份
  it('导出备份生成 JSON 文件', async () => {
    toggleReadLater({ id: 1, title: '第一篇' })
    window.$message = { success: vi.fn(), error: vi.fn() }
    const create = vi.fn(() => 'blob:backup')
    const revoke = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const wrapper = mountPage()

    await wrapper.findAll('button').find(b => b.text().includes('导出备份')).trigger('click')

    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].type).toBe('application/json')
    expect(revoke).toHaveBeenCalledWith('blob:backup')
    expect(click).toHaveBeenCalled()
    expect(window.$message.success).toHaveBeenCalledWith('备份文件已导出')
    click.mockRestore()
    delete window.$message
  })

  // 导入是合并: 新浏览器导入旧备份, 不会把这边已经收的冲掉
  it('导入备份合并到当前列表', async () => {
    toggleReadLater({ id: 1, title: '已有的' })
    window.$message = { success: vi.fn(), error: vi.fn() }
    const wrapper = mountPage()
    const backup = {
      later: [{ id: 2, title: '备份的', at: Date.now() }],
      history: [{ id: 3, title: '备份历史', at: Date.now() }],
      positions: { 6: 33 },
    }
    const file = { text: async () => JSON.stringify(backup) }

    await wrapper.vm.importBackup({ target: { files: [file], value: 'backup.json' } })

    expect(readLaterItems().value.map(item => item.title)).toEqual(expect.arrayContaining(['已有的', '备份的']))
    expect(readHistoryItems().value.map(item => item.id)).toContain(3)
    // 阅读进度也恢复, 只接受仍在可续读范围内的值
    expect(loadPosition(6)).toBe(33)
    expect(window.$message.success).toHaveBeenCalledWith('已合并备份：稍后读 2 篇，阅读历史 1 篇，阅读进度 1 篇')
    clearPosition(6)
    delete window.$message
  })

  // 导出时把阅读进度一起收进备份
  it('备份包含阅读进度', () => {
    savePosition(9, 42)
    const wrapper = mountPage()

    expect(wrapper.vm.collectPositions()).toEqual({ 9: 42 })
    clearPosition(9)
  })

  it('导入坏文件时给出失败提示', async () => {
    window.$message = { success: vi.fn(), error: vi.fn() }
    const wrapper = mountPage()
    const file = { text: async () => '{bad json' }

    await wrapper.vm.importBackup({ target: { files: [file], value: 'bad.json' } })

    expect(window.$message.error).toHaveBeenCalledWith('文件格式不对，导入失败')
    delete window.$message
  })
})
