import { flushPromises, mount } from '@vue/test-utils'
import { NImage } from 'naive-ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'

import MediaPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getUploads: vi.fn(),
    deleteUploads: vi.fn(),
    getUploadUsage: vi.fn(),
    addAlbumPhotos: vi.fn().mockResolvedValue({ code: 0 }),
    removeAlbumPhotos: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

const clipboard = vi.hoisted(() => ({ copy: vi.fn() }))
vi.mock('@vueuse/core', async importOriginal => ({
  ...await importOriginal(),
  useClipboard: () => ({ copy: clipboard.copy }),
}))

function mountPage() {
  return mount(MediaPage, {
    global: { stubs: { CommonPage: { template: '<div><slot /></div>' } } },
  })
}

const item = {
  id: 1,
  name: 'cover.png',
  url: '/public/uploaded/cover.png',
  size: 2048,
  created_at: '2026-12-01T10:00:00.000Z',
}

describe('媒体库', () => {
  beforeEach(() => {
    api.getUploads.mockReset().mockResolvedValue({
      code: 0,
      data: { page_data: [item], total: 1, page_num: 1, page_size: 12 },
    })
    api.deleteUploads.mockReset().mockResolvedValue({ code: 0 })
    api.getUploadUsage.mockReset().mockResolvedValue({ code: 0, data: { count: 1, total_size: 2048 } })
    window.$message = { success: vi.fn(), error: vi.fn() }
  })

  it('挂载后拉取第一页并渲染文件', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    expect(api.getUploads).toHaveBeenCalledWith(expect.objectContaining({
      page_num: 1,
      page_size: 12,
    }))
    expect(wrapper.vm.total).toBe(1)
  })

  // 一页十几张, 屏幕外的等滚到再加载; 缩略图地址避免下原图
  it('网格图片懒加载并走缩略图', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    const img = wrapper.findComponent(NImage)
    expect(img.props('lazy')).toBe(true)
    expect(img.props('src')).toContain('/api/thumb')
  })

  // 回归: 库里存的是不带前导斜杠的相对路径, 原样复制出去会被当成
  // 相对当前路由的地址, 粘到文章里图片就是裂的
  it('复制地址时补成完整 URL', async () => {
    api.getUploads.mockResolvedValue({
      code: 0,
      data: {
        page_data: [{ ...item, url: 'public/uploaded/cover.png' }],
        total: 1,
        page_num: 1,
        page_size: 12,
      },
    })
    clipboard.copy.mockClear()
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    await wrapper.findAll('button').find(b => b.text() === '复制地址').trigger('click')

    expect(clipboard.copy).toHaveBeenCalledWith(
      new URL('/public/uploaded/cover.png', window.location.origin).href,
    )
    expect(window.$message.success).toHaveBeenCalledWith('地址已复制')
  })

  // 快速改关键词 / 翻页时, 慢回来的旧请求不能把新结果盖掉
  it('旧请求慢回来时不覆盖后发的结果', async () => {
    const deferred = () => {
      let resolve
      const promise = new Promise((r) => {
        resolve = r
      })
      return { promise, resolve }
    }
    const oldReq = deferred()
    const newReq = deferred()
    api.getUploads.mockReset()
      .mockReturnValueOnce(oldReq.promise)
      .mockReturnValueOnce(newReq.promise)

    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getUploads).toHaveBeenCalledTimes(1))

    wrapper.vm.keyword = 'new'
    wrapper.vm.handleSearch({})
    await vi.waitFor(() => expect(api.getUploads).toHaveBeenCalledTimes(2))

    newReq.resolve({ code: 0, data: { page_data: [{ ...item, id: 2, name: 'new.png' }], total: 1 } })
    await vi.waitFor(() => expect(wrapper.vm.list[0]?.name).toBe('new.png'))

    oldReq.resolve({ code: 0, data: { page_data: [item], total: 1 } })
    await flushPromises()

    expect(wrapper.vm.list[0].name).toBe('new.png')
    expect(wrapper.vm.total).toBe(1)
    expect(wrapper.vm.loading).toBe(false)
  })

  // 回归: 首屏加载时显示「共 0 个文件」+ 空白网格, 看起来像媒体库被清空了
  it('首屏加载时显示加载中, 不显示「共 0 个文件」', async () => {
    let resolve
    api.getUploads.mockReturnValue(new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountPage()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('加载中…')
    expect(wrapper.text()).toContain('共 — 个文件')
    expect(wrapper.text()).not.toContain('共 0 个文件')

    resolve({ code: 0, data: { page_data: [item], total: 1, page_num: 1, page_size: 12 } })
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    expect(wrapper.text()).not.toContain('加载中…')
    expect(wrapper.text()).toContain('共 1 个文件')
  })

  // 失败时不能显示成「共 0 个文件 / 还没有上传记录」, 会让人以为媒体库被清空了
  it('拉取失败时显示错误提示而不是空状态, 重试成功后恢复', async () => {
    api.getUploads.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('媒体库没加载出来')
    expect(wrapper.text()).not.toContain('还没有上传记录')
    expect(wrapper.text()).toContain('共 — 个文件')

    api.getUploads.mockResolvedValue({
      code: 0,
      data: { page_data: [item], total: 1, page_num: 1, page_size: 12 },
    })
    const retry = wrapper.findAll('button').find(b => b.text().includes('重新加载'))
    await retry.trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.vm.list).toHaveLength(1)
    expect(wrapper.text()).toContain('共 1 个文件')
  })

  // 回归: 重试时先清 loadError 会让错误条消失、只剩空白, 看起来像媒体库被清空了
  it('重试在途时保持错误提示和按钮加载态', async () => {
    api.getUploads.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getUploads.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.findAll('button').find(b => b.text() === '重新加载').trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.loading).toBe(true))

    expect(wrapper.text()).toContain('媒体库没加载出来')
    expect(wrapper.findAll('button').find(b => b.text().includes('加载中')).attributes('disabled')).toBeDefined()

    resolveRetry({ code: 0, data: { page_data: [item], total: 1 } })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.text()).not.toContain('媒体库没加载出来')
  })

  // 中文输入法组词时按回车是在选词, 不能顺手查一次
  it('中文输入法组词回车不重新查询', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    const before = api.getUploads.mock.calls.length

    wrapper.vm.handleSearch({ isComposing: true })
    wrapper.vm.handleSearch({ keyCode: 229 })
    await wrapper.vm.$nextTick()
    expect(api.getUploads).toHaveBeenCalledTimes(before)

    wrapper.vm.handleSearch({})
    await vi.waitFor(() => expect(api.getUploads).toHaveBeenCalledTimes(before + 1))
  })

  // 清空按钮的 clear 事件早于 v-model 更新, 直接拿旧关键词再查一次的话,
  // 输入框空了但列表还停在旧结果里
  it('清空搜索框后按空关键词重新查询', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getUploads).toHaveBeenCalled())

    wrapper.vm.keyword = 'logo'
    wrapper.vm.handleSearch({})
    await vi.waitFor(() => expect(api.getUploads).toHaveBeenLastCalledWith(
      expect.objectContaining({ keyword: 'logo', page_num: 1 }),
    ))

    const input = wrapper.findComponent({ name: 'Input' })
    input.vm.$emit('clear')
    await vi.waitFor(() => expect(api.getUploads).toHaveBeenLastCalledWith(
      expect.objectContaining({ keyword: '', page_num: 1 }),
    ))
    expect(wrapper.vm.keyword).toBe('')
  })

  it('删空当前页后按返回结果退到上一页', async () => {
    let deleted = false
    api.getUploads.mockImplementation(({ page_num }) => Promise.resolve({
      code: 0,
      data: page_num === 2
        ? (deleted
            ? { page_data: [], total: 12 }
            : { page_data: [item], total: 13 })
        : { page_data: [item], total: 12 },
    }))
    api.deleteUploads.mockImplementation(() => {
      deleted = true
      return Promise.resolve({ code: 0 })
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    wrapper.vm.page = 2

    await wrapper.vm.handleDelete(1)

    expect(api.deleteUploads).toHaveBeenCalledWith([1])
    expect(wrapper.vm.page).toBe(1)
    expect(wrapper.vm.list).toHaveLength(1)
    expect(window.$message.success).toHaveBeenCalledWith('已删除')
  })

  // 并发删掉当前页的两条: 都按请求发出前的旧长度退页会连退两页 / 停在空页
  it('连续删掉两条后只退一页, 不停在空页', async () => {
    let deletedCount = 0
    api.getUploads.mockImplementation(({ page_num }) => {
      if (page_num === 2) {
        const remaining = 2 - deletedCount
        return Promise.resolve({
          code: 0,
          data: {
            page_data: remaining > 0 ? [item, { ...item, id: 2 }] : [],
            total: 10 + remaining,
          },
        })
      }
      return Promise.resolve({ code: 0, data: { page_data: [item], total: 10 } })
    })
    api.deleteUploads.mockImplementation(() => {
      deletedCount += 1
      return Promise.resolve({ code: 0 })
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    wrapper.vm.page = 2

    await Promise.all([wrapper.vm.handleDelete(1), wrapper.vm.handleDelete(2)])

    expect(wrapper.vm.page).toBe(1)
    expect(wrapper.vm.list).toHaveLength(1)
  })

  // 回归: 删掉的图还留在勾选里, 顶部显示「已选 N 张」却找不到那张,
  // 批量加入相册还会把已删除的 id 一起提交
  it('删除的图片从勾选里移除', async () => {
    api.getUploads.mockResolvedValue({
      code: 0,
      data: { page_data: [item, { ...item, id: 2, name: 'b.png' }], total: 2, page_num: 1, page_size: 12 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    wrapper.vm.selected.add(1)
    wrapper.vm.selected.add(2)

    await wrapper.vm.handleDelete(1)

    expect(wrapper.vm.selected.has(1)).toBe(false)
    expect(wrapper.vm.selected.has(2)).toBe(true)
  })

  // 同一条连点「确定」以前会发两次 DELETE, 两个响应都按旧长度退页
  it('删除请求在途时连点同一条只发一次', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    let resolveDelete
    api.deleteUploads.mockReset().mockImplementation(() => new Promise((r) => {
      resolveDelete = r
    }))

    const first = wrapper.vm.handleDelete(1)
    const second = wrapper.vm.handleDelete(1)
    await wrapper.vm.$nextTick()
    expect(api.deleteUploads).toHaveBeenCalledTimes(1)
    const button = wrapper.findAll('button').find(b => b.text().includes('删除'))
    expect(button.attributes('disabled')).toBeDefined()

    resolveDelete({ code: 0 })
    await Promise.all([first, second])
    await vi.waitFor(() => expect(window.$message.success).toHaveBeenCalledWith('已删除'))
  })

  // 相册: 媒体库里挑图加入前台相册, 已在相册的显示标签并可移出
  it('可以把图片加入 / 移出相册', async () => {
    api.getUploads.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...item }], total: 1, page_num: 1, page_size: 12 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    const hasAlbumTag = () => wrapper.findAll('.n-tag').some(t => t.text() === '相册')
    expect(hasAlbumTag()).toBe(false)

    const join = wrapper.findAll('button').find(b => b.text() === '加入相册')
    await join.trigger('click')
    expect(api.addAlbumPhotos).toHaveBeenCalledWith([1])
    expect(wrapper.vm.list[0].in_album).toBe(true)
    expect(window.$message.success).toHaveBeenCalledWith('已加入相册')
    expect(hasAlbumTag()).toBe(true)

    const leave = wrapper.findAll('button').find(b => b.text() === '移出相册')
    await leave.trigger('click')
    expect(api.removeAlbumPhotos).toHaveBeenCalledWith([1])
    expect(wrapper.vm.list[0].in_album).toBe(false)
    expect(window.$message.success).toHaveBeenCalledWith('已移出相册')
  })

  // 勾选多张后批量加入 / 移出相册
  it('勾选多张可以批量加入相册', async () => {
    api.getUploads.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...item }, { ...item, id: 2, name: 'b.png' }], total: 2, page_num: 1, page_size: 12 },
    })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    wrapper.vm.toggleSelect(1)
    wrapper.vm.toggleSelect(2)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('已选 2 张')

    const callsBefore = api.getUploads.mock.calls.length
    await wrapper.findAll('button').find(b => b.text() === '批量加入相册').trigger('click')
    expect(api.addAlbumPhotos).toHaveBeenCalledWith([1, 2])
    expect(window.$message.success).toHaveBeenCalledWith('已把 2 张图片加入相册')
    expect(wrapper.vm.selected.size).toBe(0)
    expect(api.getUploads.mock.calls.length).toBeGreaterThan(callsBefore)
  })

  // 同一条连点只发一次, 不同图片互不影响
  it('加入相册在途时连点同一条只发一次', async () => {
    api.getUploads.mockResolvedValue({
      code: 0,
      data: { page_data: [{ ...item }], total: 1, page_num: 1, page_size: 12 },
    })
    let resolveJoin
    api.addAlbumPhotos.mockImplementation(() => new Promise((r) => {
      resolveJoin = r
    }))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))

    const first = wrapper.vm.toggleAlbum(wrapper.vm.list[0])
    const second = wrapper.vm.toggleAlbum(wrapper.vm.list[0])
    await wrapper.vm.$nextTick()
    expect(api.addAlbumPhotos).toHaveBeenCalledTimes(1)

    resolveJoin({ code: 0 })
    await Promise.all([first, second])
    expect(wrapper.vm.list[0].in_album).toBe(true)
  })

  it('文件大小按 B / KB / MB 展示', () => {
    const wrapper = mountPage()
    expect(wrapper.vm.sizeText(512)).toBe('512 B')
    expect(wrapper.vm.sizeText(2048)).toBe('2 KB')
    expect(wrapper.vm.sizeText(3 * 1024 * 1024)).toBe('3.0 MB')
  })

  // 媒体库总用量: 显示占用空间, 删除后跟着刷新
  it('显示媒体库总用量', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    await vi.waitFor(() => expect(wrapper.text()).toContain('占用 2 KB'))

    api.getUploadUsage.mockResolvedValue({ code: 0, data: { count: 0, total_size: 0 } })
    api.deleteUploads.mockResolvedValue({ code: 0 })
    await wrapper.vm.handleDelete(1)
    await vi.waitFor(() => expect(wrapper.text()).toContain('占用 0 B'))
  })
})
