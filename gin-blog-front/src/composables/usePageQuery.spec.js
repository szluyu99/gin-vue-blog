import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, reactive } from 'vue'

import { clampPage, parsePageQuery, usePageQuery } from './usePageQuery'

// mock 工厂在模块导入时就会执行, 这里只用闭包把两个对象留到调用时再取
const routeState = reactive({ query: { page: undefined } })
const routerMock = { replace: vi.fn() }

vi.mock('vue-router', async importOriginal => ({
  ...await importOriginal(),
  useRoute: () => routeState,
  useRouter: () => routerMock,
}))

function mountPage() {
  const Page = defineComponent({
    setup() {
      return { page: usePageQuery() }
    },
    render: () => null,
  })
  return mount(Page)
}

describe('parsePageQuery', () => {
  it('只接受正整数, 其余按第 1 页处理', () => {
    expect(parsePageQuery('3')).toBe(3)
    expect(parsePageQuery(2)).toBe(2)
    expect(parsePageQuery(undefined)).toBe(1)
    expect(parsePageQuery('0')).toBe(1)
    expect(parsePageQuery('-2')).toBe(1)
    expect(parsePageQuery('abc')).toBe(1)
  })
})

describe('clampPage', () => {
  it('页码超过总页数时收回到最后一页', () => {
    expect(clampPage(99, 25, 10)).toBe(3)
    expect(clampPage(3, 25, 10)).toBe(3)
    expect(clampPage(2, 25, 10)).toBe(2)
  })

  it('没有数据时回到第 1 页', () => {
    expect(clampPage(5, 0, 10)).toBe(1)
  })
})

describe('usePageQuery', () => {
  beforeEach(() => {
    routeState.query = { page: undefined }
    routerMock.replace.mockReset().mockImplementation(({ query }) => {
      routeState.query = query
    })
  })

  it('初始页码取自地址栏', () => {
    routeState.query = { page: '3', name: '后端' }
    const wrapper = mountPage()

    expect(wrapper.vm.page).toBe(3)
    // 初始化不改写地址
    expect(routerMock.replace).not.toHaveBeenCalled()
  })

  // 地址里的 page 非法时本地按第 1 页渲染, 地址栏也要同步, 否则分享出去
  // 的链接和实际看到的页不一致
  it('初始页码非法时同步写回地址', () => {
    routeState.query = { name: '后端', page: 'abc' }
    const wrapper = mountPage()

    expect(wrapper.vm.page).toBe(1)
    expect(routerMock.replace).toHaveBeenCalledWith({ query: { name: '后端', page: undefined } })
  })

  it('初始页码带小数时按整数页同步地址', () => {
    routeState.query = { page: '3.5' }
    const wrapper = mountPage()

    expect(wrapper.vm.page).toBe(3)
    expect(routerMock.replace).toHaveBeenCalledWith({ query: { page: '3' } })
  })

  it('翻页时把页码写回地址, 保留其它查询参数', async () => {
    routeState.query = { name: '后端' }
    const wrapper = mountPage()

    wrapper.vm.page = 2
    await wrapper.vm.$nextTick()

    expect(routerMock.replace).toHaveBeenCalledWith({ query: { name: '后端', page: '2' } })
  })

  it('回到第 1 页时删掉 page 参数, 地址保持干净', async () => {
    routeState.query = { name: '后端', page: '2' }
    const wrapper = mountPage()

    wrapper.vm.page = 1
    await wrapper.vm.$nextTick()

    expect(routerMock.replace).toHaveBeenCalledWith({ query: { name: '后端', page: undefined } })
  })

  it('前进 / 后退改了地址里的页码时同步回页面', async () => {
    routeState.query = { page: '2' }
    const wrapper = mountPage()

    routeState.query = { page: '4' }
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.page).toBe(4)
  })

  it('地址里的页码非法时退回第 1 页', async () => {
    routeState.query = { page: '2' }
    const wrapper = mountPage()

    routeState.query = { page: 'oops' }
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.page).toBe(1)
  })
})
