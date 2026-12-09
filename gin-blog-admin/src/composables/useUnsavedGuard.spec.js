import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { resetSkipUnsavedGuard, skipUnsavedGuard, useUnsavedGuard } from './useUnsavedGuard'

const leaveGuards = []
const updateGuards = []
vi.mock('vue-router', () => ({
  onBeforeRouteLeave: fn => leaveGuards.push(fn),
  onBeforeRouteUpdate: fn => updateGuards.push(fn),
}))

function mountWith(isDirty) {
  let api
  const wrapper = mount(defineComponent({
    setup() {
      api = useUnsavedGuard(isDirty)
      return () => h('div')
    },
  }))
  return { wrapper, api }
}

describe('useUnsavedGuard', () => {
  it('没改动时放行, 有改动时站内跳转走确认框', async () => {
    const isDirty = ref(false)
    const confirm = vi.fn()
    window.$dialog = { confirm }
    const { wrapper } = mountWith(isDirty)
    const guard = leaveGuards.at(-1)

    expect(guard()).toBe(true)
    isDirty.value = true
    const result = guard()
    confirm.mock.calls[0][0].cancel()
    await expect(result).resolves.toBe(false)
    wrapper.unmount()
  })

  // 回归: 两个「修改文章」页签共用 write/:id 路由记录, 切换只改参数,
  // 不会触发 leave; 以前会直接重载目标文章, 未保存内容无声丢失
  it('同一路由记录内换参数也要确认', async () => {
    const isDirty = ref(true)
    const confirm = vi.fn()
    window.$dialog = { confirm }
    const { wrapper } = mountWith(isDirty)
    const guard = updateGuards.at(-1)

    const result = guard()
    confirm.mock.calls[0][0].cancel()
    await expect(result).resolves.toBe(false)
    wrapper.unmount()
  })

  it('卸载后不再拦关闭浏览器标签', () => {
    const isDirty = ref(true)
    const { wrapper } = mountWith(isDirty)
    const before = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(before)
    expect(before.defaultPrevented).toBe(true)

    wrapper.unmount()
    const after = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
  })

  // 退出登录 / 强制下线时登录态已经清掉, 不能停在编辑页;
  // 否则用户取消确认框后会卡在「已登出但页面还在」的状态
  it('退出登录跳过未保存确认, 之后恢复', async () => {
    const isDirty = ref(true)
    const confirm = vi.fn()
    window.$dialog = { confirm }
    const { wrapper } = mountWith(isDirty)

    skipUnsavedGuard()
    expect(await leaveGuards.at(-1)()).toBe(true)
    expect(confirm).not.toHaveBeenCalled()

    // 标记只在退出跳转期间生效, 复位后普通跳转照常确认
    resetSkipUnsavedGuard()
    const result = leaveGuards.at(-1)()
    confirm.mock.calls[0][0].cancel()
    await expect(result).resolves.toBe(false)
    wrapper.unmount()
  })
})
