// 菜单 / 接口的树形搜索要和后端一致: 命中子节点时保留父节点
import { describe, expect, it } from 'vitest'

import { mockAdapter } from './index.js'

function get(path, params = {}) {
  return mockAdapter({ method: 'get', url: path, baseURL: '/api', params })
}

async function list(path, keyword) {
  const resp = await get(path, { keyword })
  return resp.data.data
}

describe('mock 菜单 / 接口搜索', () => {
  it('命中二级菜单时保留它所在的目录', async () => {
    expect(await list('/menu/list', '文章列表')).toEqual([
      expect.objectContaining({
        name: '文章管理',
        children: [expect.objectContaining({ name: '文章列表', children: null })],
      }),
    ])
  })

  it('命中接口时保留它所在的模块', async () => {
    expect(await list('/resource/list', '文章列表')).toEqual([
      expect.objectContaining({
        name: '文章模块',
        children: [expect.objectContaining({ name: '文章列表', children: null })],
      }),
    ])
  })

  it('命中父节点时不带出没命中的子节点', async () => {
    expect(await list('/menu/list', '文章管理')).toEqual([
      expect.objectContaining({ name: '文章管理', children: null }),
    ])
  })

  it('什么都没命中时返回空数组', async () => {
    expect(await list('/menu/list', '不存在的菜单')).toEqual([])
    expect(await list('/resource/list', '不存在的接口')).toEqual([])
  })
})
