import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, KeepAlive, nextTick, ref } from 'vue'

import { useArticleDraft } from './useArticleDraft'

const KEY = 'gvb-article-draft:new'

function makeComponent({ loading = false } = {}) {
  return defineComponent({
    setup() {
      const formModel = ref({ title: '', content: '' })
      const isLoading = ref(loading)
      useArticleDraft({
        formModel,
        isDirty: computed(() => formModel.value.title !== ''),
        loading: isLoading,
      })
      return { formModel }
    },
    render: () => h('div'),
  })
}

describe('useArticleDraft', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('改动后防抖 800ms 才落盘', async () => {
    const wrapper = mount(makeComponent())
    wrapper.vm.formModel.title = '写了一半'
    await nextTick()
    expect(localStorage.getItem(KEY)).toBeNull()

    vi.advanceTimersByTime(799)
    expect(localStorage.getItem(KEY)).toBeNull()

    vi.advanceTimersByTime(1)
    expect(JSON.parse(localStorage.getItem(KEY)).form.title).toBe('写了一半')
  })

  it('详情还在加载时不把空表单写进去', async () => {
    const wrapper = mount(makeComponent({ loading: true }))
    wrapper.vm.formModel.title = '晚点再存'
    await nextTick()
    vi.advanceTimersByTime(1000)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('keep-alive 切走时把还没到防抖时间的内容补上', async () => {
    const Draft = makeComponent()
    const Host = defineComponent({
      components: { Draft },
      data: () => ({ show: true }),
      render() {
        return h('div', [
          h('button', { onClick: () => { this.show = false } }),
          h(KeepAlive, null, { default: () => (this.show ? h(Draft) : null) }),
        ])
      },
    })
    const wrapper = mount(Host)
    wrapper.findComponent(Draft).vm.formModel.title = '切走前'
    await nextTick()

    wrapper.vm.show = false
    await nextTick()
    await nextTick()
    expect(JSON.parse(localStorage.getItem(KEY)).form.title).toBe('切走前')
  })
})
