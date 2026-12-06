import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { useUnsavedGuard } from './useUnsavedGuard'

const leaveGuards = []
vi.mock('vue-router', () => ({ onBeforeRouteLeave: fn => leaveGuards.push(fn) }))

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
})
