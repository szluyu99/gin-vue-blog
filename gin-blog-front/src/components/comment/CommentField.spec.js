import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CommentField from './CommentField.vue'

vi.mock('@/api', () => ({
  default: {
    saveComment: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountField() {
  return mount(CommentField, {
    props: { show: true, type: 1, topicId: 1 },
    attachTo: document.body,
  })
}

beforeEach(() => {
  document.body.innerHTML = ''
  setActivePinia(createPinia())
  window.$message = { info: vi.fn(), error: vi.fn(), warning: vi.fn() }
})

describe('评论表情框', () => {
  it('点表情按钮打开, 选中后插入到光标位置', async () => {
    const wrapper = mountField()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('abc')

    const toggle = wrapper.find('button[aria-label="插入表情"]')
    await toggle.trigger('click')
    expect(wrapper.find('[role="dialog"][aria-label="表情"]').exists()).toBe(true)
    expect(toggle.attributes('aria-expanded')).toBe('true')

    // 光标放在 b 和 c 之间
    textarea.element.focus()
    textarea.element.setSelectionRange(1, 1)

    const emojiButton = wrapper.findAll('[role="dialog"] button')[0]
    const emoji = emojiButton.text()
    await emojiButton.trigger('click')

    expect(textarea.element.value).toBe(`a${emoji}bc`)
    // 插入后光标在表情后面
    expect(textarea.element.selectionStart).toBe(1 + emoji.length)
    wrapper.unmount()
  })

  it('点表情框以外的地方会关掉', async () => {
    const wrapper = mountField()
    await wrapper.find('button[aria-label="插入表情"]').trigger('click')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
