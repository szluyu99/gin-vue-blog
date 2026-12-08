import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import TalkPage from './index.vue'

vi.mock('@/api', () => ({
  default: {
    getTalks: vi.fn().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } }),
    saveOrUpdateTalk: vi.fn().mockResolvedValue({ code: 0 }),
    deleteTalks: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountPage() {
  return mount(TalkPage, {
    global: { stubs: { CommonPage: { template: '<div><slot name="action" /><slot /></div>' } } },
  })
}

describe('说说管理', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.getTalks.mockReset().mockResolvedValue({ code: 0, data: { page_data: [], total: 0 } })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
  })

  // naive-ui 2.45.3 用 tab prop 渲染不出标签文字, 页面改用 #tab 插槽
  it('状态标签显示全部 / 公开 / 私密', () => {
    const wrapper = mountPage()
    const labels = wrapper.findAll('.n-tabs-tab__label').map(e => e.text())

    expect(labels).toEqual(['全部', '公开', '私密'])
  })
})
