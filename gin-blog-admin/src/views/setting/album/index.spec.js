import { mount } from '@vue/test-utils'
import { NImage } from 'naive-ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'

import AlbumPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getAlbums: vi.fn(),
    updateAlbumCaption: vi.fn(),
    moveAlbumPhoto: vi.fn(),
    removeAlbumPhotos: vi.fn(),
    getAlbumCollections: vi.fn(),
    createAlbumCollection: vi.fn(),
    renameAlbumCollection: vi.fn(),
    deleteAlbumCollection: vi.fn(),
    setAlbumPhotoCollection: vi.fn(),
  },
}))

function mountPage() {
  return mount(AlbumPage, {
    global: {
      stubs: {
        CommonPage: { template: '<div><slot name="action" /><slot /></div>' },
        RouterLink: { props: ['to'], template: '<a><slot /></a>' },
      },
    },
  })
}

function photo(id, uploadId, caption = '') {
  return {
    id,
    upload_id: uploadId,
    url: `public/uploaded/${uploadId}.png`,
    name: `${uploadId}.png`,
    caption,
    collection_id: 0,
    collection_name: '',
    sort: 0,
    created_at: '2026-12-01T10:00:00.000Z',
  }
}

const listResp = list => ({ code: 0, data: { page_data: list, total: list.length, page_num: 1, page_size: 100 } })

describe('相册管理', () => {
  beforeEach(() => {
    api.getAlbums.mockReset().mockResolvedValue(listResp([photo(1, 11, '第一张'), photo(2, 12)]))
    api.updateAlbumCaption.mockReset().mockResolvedValue({ code: 0 })
    api.moveAlbumPhoto.mockReset().mockResolvedValue({ code: 0 })
    api.removeAlbumPhotos.mockReset().mockResolvedValue({ code: 0 })
    api.getAlbumCollections.mockReset().mockResolvedValue({ code: 0, data: [] })
    api.createAlbumCollection.mockReset().mockResolvedValue({ code: 0 })
    api.renameAlbumCollection.mockReset().mockResolvedValue({ code: 0 })
    api.deleteAlbumCollection.mockReset().mockResolvedValue({ code: 0 })
    api.setAlbumPhotoCollection.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn() }
  })

  // 回归: 首屏加载时显示「共 0 张」加一片空白, 看起来像相册被清空了
  it('首屏加载时显示加载中, 不显示「共 0 张」', async () => {
    let resolve
    api.getAlbums.mockReturnValue(new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountPage()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('加载中…')
    expect(wrapper.text()).not.toContain('共 0 张')

    resolve(listResp([photo(1, 11, '第一张')]))
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(1))
    expect(wrapper.text()).not.toContain('加载中…')
    expect(wrapper.text()).toContain('共 1 张')
  })

  it('拉取相册并按顺序渲染, 保存按钮在没改动时禁用', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    expect(api.getAlbums).toHaveBeenCalledWith({ page_num: 1, page_size: 100 })
    expect(wrapper.vm.list[0].draft).toBe('第一张')
    const saveButtons = wrapper.findAll('button').filter(b => b.text() === '保存')
    expect(saveButtons[0].attributes('disabled')).toBeDefined()
    expect(saveButtons[1].attributes('disabled')).toBeDefined()
  })

  // 说明改完保存: 调用接口并更新本地基准, 空说明也能保存 (前台退回文件名)
  // 相册一次最多 100 张, 屏幕外的等滚到再加载
  it('照片网格懒加载并走缩略图', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    const img = wrapper.findComponent(NImage)
    expect(img.props('lazy')).toBe(true)
    expect(img.props('src')).toContain('/api/thumb')
  })

  it('修改说明后保存', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    wrapper.vm.list[1].draft = '  第二张  '
    await wrapper.vm.$nextTick()
    const saveButtons = wrapper.findAll('button').filter(b => b.text() === '保存')
    expect(saveButtons[1].attributes('disabled')).toBeUndefined()

    await saveButtons[1].trigger('click')
    expect(api.updateAlbumCaption).toHaveBeenCalledWith(12, '第二张')
    expect(wrapper.vm.list[1].caption).toBe('第二张')
    expect(window.$message.success).toHaveBeenCalledWith('说明已保存')
  })

  // 回归: 在别的照片上点排序会重新拉取, 以前会把正在编辑、还没保存的说明草稿
  // 用服务端旧值盖掉, 输入的内容直接没了
  it('重新拉取时保留未保存的说明草稿', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    wrapper.vm.list[0].draft = '改了一半'
    await wrapper.vm.move(wrapper.vm.list[1], 'up')

    expect(api.moveAlbumPhoto).toHaveBeenCalledWith(2, 'up')
    expect(wrapper.vm.list[0].draft).toBe('改了一半')
  })

  // 只多打了空格不算改动: 保存按钮不亮, 点了也不应该发请求 / 提示保存成功
  it('草稿只多了空白时不发保存请求, 输入框归一化', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    wrapper.vm.list[0].draft = '  第一张  '
    await wrapper.vm.$nextTick()
    const saveButtons = wrapper.findAll('button').filter(b => b.text() === '保存')
    expect(saveButtons[0].attributes('disabled')).toBeDefined()

    await wrapper.vm.saveCaption(wrapper.vm.list[0])
    expect(api.updateAlbumCaption).not.toHaveBeenCalled()
    expect(wrapper.vm.list[0].draft).toBe('第一张')
    expect(window.$message.success).not.toHaveBeenCalled()
  })

  // 顺序调整交给后端, 成功后重新拉取
  it('上移 / 下移调用接口并刷新, 第一张不能上移', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))
    const callsBefore = api.getAlbums.mock.calls.length

    const upButtons = wrapper.findAll('button').filter(b => b.text() === '上移')
    expect(upButtons[0].attributes('disabled')).toBeDefined()

    await upButtons[1].trigger('click')
    expect(api.moveAlbumPhoto).toHaveBeenCalledWith(2, 'up')
    expect(api.getAlbums.mock.calls.length).toBeGreaterThan(callsBefore)
  })

  it('移出相册只删关联并刷新', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    await wrapper.vm.remove(wrapper.vm.list[0])
    expect(api.removeAlbumPhotos).toHaveBeenCalledWith([11])
    expect(window.$message.success).toHaveBeenCalledWith('已移出相册')
    expect(api.getAlbums.mock.calls.length).toBeGreaterThan(1)
  })

  // 失败时给重试, 不能显示成「相册还是空的」
  it('加载失败显示重试, 重试成功后恢复', async () => {
    api.getAlbums.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))
    expect(wrapper.text()).toContain('相册没加载出来')
    expect(wrapper.text()).not.toContain('相册还是空的')

    api.getAlbums.mockResolvedValue(listResp([photo(3, 13, '第三张')]))
    await wrapper.vm.fetchList()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
    expect(wrapper.vm.list).toHaveLength(1)
  })

  // 每张照片可以从下拉里切换合集, 卡片上的合集名跟着变
  it('每张照片可以切换合集', async () => {
    api.getAlbumCollections.mockResolvedValue({ code: 0, data: [{ id: 5, name: '旅行', sort: 0, count: 2 }] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.list).toHaveLength(2))

    await wrapper.vm.changeCollection(wrapper.vm.list[0], 5)

    expect(api.setAlbumPhotoCollection).toHaveBeenCalledWith(11, 5)
    expect(wrapper.vm.list[0].collection_id).toBe(5)
    expect(wrapper.vm.list[0].collection_name).toBe('旅行')
    expect(window.$message.success).toHaveBeenCalledWith('已放进合集')
  })

  // 合集管理: 新建时去空格, 改名同步照片卡片, 删除后照片回到未分组
  it('新建 / 改名 / 删除合集', async () => {
    api.getAlbumCollections
      .mockResolvedValueOnce({ code: 0, data: [{ id: 5, name: '旅行', sort: 0, count: 1 }] })
      .mockResolvedValueOnce({ code: 0, data: [
        { id: 5, name: '旅行', sort: 0, count: 1 },
        { id: 6, name: '日常', sort: 1, count: 0 },
      ] })
      .mockResolvedValue({ code: 0, data: [{ id: 5, name: '出行', sort: 0, count: 1 }] })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.collections).toHaveLength(1))

    wrapper.vm.newCollectionName = '  日常 '
    await wrapper.vm.createCollection()
    expect(api.createAlbumCollection).toHaveBeenCalledWith('日常')
    await vi.waitFor(() => expect(wrapper.vm.collections).toHaveLength(2))

    const travel = wrapper.vm.collections[0]
    travel.draft = '出行'
    await wrapper.vm.renameCollection(travel)
    expect(api.renameAlbumCollection).toHaveBeenCalledWith(5, '出行')
    expect(travel.name).toBe('出行')

    await wrapper.vm.removeCollection(travel)
    expect(api.deleteAlbumCollection).toHaveBeenCalledWith(5)
  })
})
