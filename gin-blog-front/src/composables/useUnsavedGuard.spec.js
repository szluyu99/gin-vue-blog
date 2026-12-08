import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'

import { resetSkipUnsavedGuard, skipUnsavedGuard, useUnsavedGuard } from './useUnsavedGuard'

// onBeforeRouteLeave 只能在路由上下文里调用; 这里把它换成可手动触发的钩子
const routeGuard = vi.hoisted(() => ({ leave: null }))
vi.mock('vue-router', () => ({
  onBeforeRouteLeave: (fn) => {
    routeGuard.leave = fn
  },
}))

const wrappers = []
function mountGuard(isDirty) {
  let guard
  const Comp = defineComponent({
    setup() {
      guard = useUnsavedGuard(isDirty)
      return () => h('div')
    },
  })
  const wrapper = mount(Comp)
  wrappers.push(wrapper)
  return { wrapper, guard }
}

describe('useUnsavedGuard', () => {
  beforeEach(() => {
    routeGuard.leave = null
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })

  afterEach(() => {
    // beforeunload 监听挂在 window 上, 不卸载会把下一条用例也拦住
    wrappers.splice(0).forEach(wrapper => wrapper.unmount())
    vi.restoreAllMocks()
  })

  it('没有改动时直接放行, 连路由守卫也不拦截', () => {
    const { guard } = mountGuard(ref(false))
    expect(guard.confirmLeave()).toBe(true)
    expect(window.confirm).not.toHaveBeenCalled()
    expect(routeGuard.leave()).toBe(true)
  })

  it('有改动时由用户确认, 取消就留在当前页', () => {
    const { guard } = mountGuard(ref(true))
    window.confirm.mockReturnValueOnce(false)
    expect(guard.confirmLeave()).toBe(false)
    expect(window.confirm).toHaveBeenCalledTimes(1)

    window.confirm.mockReturnValueOnce(true)
    expect(routeGuard.leave()).toBe(true)
  })

  it('有改动时关闭 / 刷新标签页会触发浏览器确认', () => {
    const { wrapper } = mountGuard(ref(true))
    const event = new Event('beforeunload', { cancelable: true })
    expect(window.dispatchEvent(event)).toBe(false)

    // 取消挂载后监听要摘掉, 不然切走再回来还在拦
    wrapper.unmount()
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  })

  it('没有改动时 beforeunload 不拦', () => {
    mountGuard(ref(false))
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  })

  // 退出登录时登录态已经清掉, 不能停在「已登出但页面还在」
  it('退出登录跳过未保存确认, 复位后恢复', () => {
    const { guard } = mountGuard(ref(true))
    skipUnsavedGuard()

    expect(guard.confirmLeave()).toBe(true)
    expect(window.confirm).not.toHaveBeenCalled()

    resetSkipUnsavedGuard()
    window.confirm.mockReturnValueOnce(false)
    expect(guard.confirmLeave()).toBe(false)
  })
})
