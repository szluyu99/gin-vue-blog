import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useUserStore } from '@/store'
import CommentField from './CommentField.vue'

vi.mock('@/api', () => ({
  default: {
    saveComment: vi.fn().mockResolvedValue({ code: 0 }),
  },
}))

function mountField(props = {}) {
  return mount(CommentField, {
    props: { show: true, type: 1, topicId: 1, ...props },
    attachTo: document.body,
  })
}

beforeEach(() => {
  document.body.innerHTML = ''
  // 草稿会写到 localStorage: 每个用例从空存储开始, 免得互相串
  localStorage.clear()
  setActivePinia(createPinia())
  window.$message = { info: vi.fn(), error: vi.fn(), warning: vi.fn() }
})

describe('评论表情框', () => {
  // 接近 500 字上限才显示字数, 平时不占位置
  it('快到字数上限时显示计数', async () => {
    const wrapper = mountField()
    const textarea = wrapper.find('textarea')

    await textarea.setValue('字'.repeat(400))
    expect(wrapper.find('[data-comment-count]').exists()).toBe(false)

    await textarea.setValue('字'.repeat(460))
    expect(wrapper.find('[data-comment-count]').text()).toBe('460 / 500')
  })
  // 输入框外层原来是 ml-3 w-full, 和左边头像一起超出容器
  it('输入区允许收缩, 不会超出容器宽度', () => {
    const wrapper = mountField()
    const box = wrapper.find('textarea').element.closest('.min-w-0')
    expect(box).not.toBeNull()
    expect(box.classList.contains('flex-1')).toBe(true)
    wrapper.unmount()
  })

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

  // 常用表情不用每次在长列表里翻: 用过的排到最前, 下次打开还在
  it('用过的表情进入最近使用, 刷新后保留', async () => {
    const wrapper = mountField()
    await wrapper.find('button[aria-label="插入表情"]').trigger('click')
    const emoji = wrapper.findAll('[role="dialog"] button')[0].text()
    await wrapper.findAll('[role="dialog"] button')[0].trigger('click')

    const recent = wrapper.find('[data-recent-emojis]')
    expect(recent.exists()).toBe(true)
    expect(recent.text()).toContain('最近使用')
    expect(recent.find('button').text()).toBe(emoji)
    wrapper.unmount()

    // 重新挂载后从 localStorage 恢复
    const again = mountField()
    await again.find('button[aria-label="插入表情"]').trigger('click')
    expect(again.find('[data-recent-emojis] button').text()).toBe(emoji)
    again.unmount()
  })

  // 存储里混进坏数据 / 改过的表情时不能把面板渲染坏
  it('最近使用会过滤掉非法记录', async () => {
    localStorage.setItem('blog-recent-emojis', JSON.stringify(['🔥', 'not-emoji', 42]))
    const wrapper = mountField()
    await wrapper.find('button[aria-label="插入表情"]').trigger('click')

    const recent = wrapper.find('[data-recent-emojis]')
    expect(recent.text()).toContain('🔥')
    expect(recent.text()).not.toContain('not-emoji')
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

  // 键盘打开后焦点仍在按钮上, Esc 要能关掉并把焦点留在原处, 不能掉到 body
  it('按 Esc 关闭表情框并把焦点还给表情按钮', async () => {
    const wrapper = mountField()
    const toggle = wrapper.find('button[aria-label="插入表情"]')
    toggle.element.focus()
    await toggle.trigger('click')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)

    await toggle.trigger('keydown', { key: 'Escape' })

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(toggle.element)
    wrapper.unmount()
  })

  // 刷新后登录标记还在, 资料请求可能还没回来: 不能因此弹登录框
  it('已登录但资料未返回时也能提交评论', async () => {
    const wrapper = mountField()
    useUserStore().setLoggedIn()
    await wrapper.find('textarea').setValue('资料还没回来')

    await wrapper.findAll('button').find(b => b.text() === '提交').trigger('click')
    await vi.waitFor(() => expect(api.saveComment).toHaveBeenCalled())
    wrapper.unmount()
  })

  it('ctrl+Enter 直接提交评论, 普通 Enter 不提交', async () => {
    const wrapper = mountField()
    useUserStore().userInfo = { ...useUserStore().userInfo, id: 1 }
    useUserStore().setLoggedIn()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('快捷键评论')

    await textarea.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('afterSubmit')).toBeUndefined()

    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await vi.waitFor(() => expect(wrapper.emitted('afterSubmit')).toBeTruthy())
    expect(textarea.element.value).toBe('')
    wrapper.unmount()
  })

  // 回归: 输入框原来写死 ghostwhite 底色, 深色模式下浅色文字压上去几乎看不见
  it('输入框底色和文字色跟主题变量走', () => {
    const wrapper = mountField()
    const textarea = wrapper.find('textarea')
    const classes = textarea.classes()

    expect(classes).toContain('bg-surface-soft')
    expect(classes).toContain('text-main')
    expect(classes).not.toContain('bg-light-400')
    // 读屏靠 aria-label 知道这是评论框, 不能只靠 placeholder
    expect(textarea.attributes('aria-label')).toBe('评论内容')
    // scoped 样式里也不能再写死浅色底
    const source = readFileSync(resolve(__dirname, 'CommentField.vue'), 'utf-8')
    expect(source).not.toContain('ghostwhite')
    wrapper.unmount()
  })

  it('输入框旁的头像和评论列表一样裁成圆形', () => {
    const wrapper = mountField()
    const img = wrapper.find('img[alt="我的头像"]')
    expect(img.classes()).toEqual(expect.arrayContaining(['h-9', 'w-9', 'rounded-full', 'object-cover']))
    wrapper.unmount()
  })

  // 回归: 描边原来写死 #90939950, 深色/彩色主题下和背景几乎融在一起;
  // 「取消」用的 bg-bluegray 在主题里根本没有这个颜色, 渲染出来还是主色按钮
  it('回复框描边和取消按钮都走主题 token', () => {
    const wrapper = mount(CommentField, {
      props: { show: true, type: 1, topicId: 1, nickname: '小明' },
      attachTo: document.body,
    })

    const field = wrapper.find('textarea').element.closest('.mt-4')
    expect(field.classList.contains('border-line')).toBe(true)
    expect(field.classList.contains('border-color-#90939950')).toBe(false)

    const cancel = wrapper.findAll('button').find(b => b.text() === '取消')
    expect(cancel).toBeTruthy()
    expect(cancel.classes()).toContain('btn-secondary')
    expect(cancel.classes()).not.toContain('bg-bluegray')
    wrapper.unmount()
  })

  // 输入框去掉了浏览器默认 outline, 必须有主题色焦点环, 否则键盘用户看不到焦点在哪
  it('输入框用主题色焦点环代替被去掉的 outline', () => {
    const wrapper = mountField()
    expect(wrapper.find('textarea').classes()).toEqual(expect.arrayContaining(['focus:ring-2', 'focus:ring-primary/60']))
    wrapper.unmount()
  })

  // 后端按 comment.content varchar(500) 拒绝超长内容, 输入框先拦住
  it('评论长度上限与后端列宽一致', () => {
    const wrapper = mountField()
    expect(wrapper.find('textarea').attributes('maxlength')).toBe('500')
    wrapper.unmount()
  })
})

describe('评论提交', () => {
  it('请求还没回来时再点提交不会重复发', async () => {
    let resolve
    api.saveComment.mockReset().mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    useUserStore().userInfo = { id: 1, nickname: '我' }
    useUserStore().setLoggedIn()

    const wrapper = mountField()
    await wrapper.find('textarea').setValue('第一条评论')
    const submit = wrapper.findAll('button').find(b => b.text() === '提交')

    await submit.trigger('click')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await submit.trigger('click')
    expect(api.saveComment).toHaveBeenCalledTimes(1)
    expect(submit.attributes('disabled')).toBeDefined()

    resolve({ code: 0 })
    await vi.waitFor(() => expect(submit.attributes('disabled')).toBeUndefined())
    wrapper.unmount()
  })

  // 需要审核时不显示「评论成功」: 内容其实还没公开
  it('需要审核时提示审核后可见, 并把结果带给父组件', async () => {
    api.saveComment.mockReset().mockResolvedValue({ code: 0, data: { id: 9, is_review: false } })
    useUserStore().userInfo = { id: 1, nickname: '我' }
    useUserStore().setLoggedIn()

    const wrapper = mountField()
    await wrapper.find('textarea').setValue('等审核的评论')
    await wrapper.findAll('button').find(b => /提交/.test(b.text())).trigger('click')

    await vi.waitFor(() => expect(window.$message.info).toHaveBeenCalledWith('评论已提交，审核通过后可见'))
    expect(wrapper.emitted('afterSubmit')[0][0]).toMatchObject({ id: 9, is_review: false })
    wrapper.unmount()
  })

  it('失败后可以重新提交', async () => {
    api.saveComment.mockReset().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ code: 0 })
    useUserStore().userInfo = { id: 1, nickname: '我' }
    useUserStore().setLoggedIn()

    const wrapper = mountField()
    await wrapper.find('textarea').setValue('再试一次')
    const submit = () => wrapper.findAll('button').find(b => /提交/.test(b.text()))

    await submit().trigger('click')
    await vi.waitFor(() => expect(submit().attributes('disabled')).toBeUndefined())
    expect(wrapper.find('textarea').element.value).toBe('再试一次')

    await submit().trigger('click')
    await vi.waitFor(() => expect(api.saveComment).toHaveBeenCalledTimes(2))
    wrapper.unmount()
  })
})

describe('回复框焦点', () => {
  it('autofocus 时挂载后光标在输入框里', async () => {
    const wrapper = mountField({ nickname: '小明', replyUserId: 2, parentId: 5, autofocus: true })
    await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(wrapper.find('textarea').element)
    wrapper.unmount()
  })

  it('普通评论框不抢焦点', () => {
    const wrapper = mountField()
    expect(document.activeElement).not.toBe(wrapper.find('textarea').element)
    wrapper.unmount()
  })
})

describe('评论草稿', () => {
  // 用户写了一半切到别的文章 / 刷新, 回来不该重新敲一遍
  it('切走再回来, 草稿还在并给出提示', async () => {
    const first = mountField()
    await first.find('textarea').setValue('还没写完的评论')
    first.unmount()

    const second = mountField()
    // 恢复发生在 onMounted, DOM 要等一次刷新
    await vi.waitFor(() => expect(second.find('textarea').element.value).toBe('还没写完的评论'))
    expect(second.find('[data-draft-hint]').exists()).toBe(true)

    // 用户一动手, 说明已经看到了, 提示收起来
    await second.find('textarea').trigger('input')
    expect(second.find('[data-draft-hint]').exists()).toBe(false)
    second.unmount()
  })

  // 草稿直接点「提交」发出去后, 提示也要收起
  it('发送恢复的草稿后不再显示提示', async () => {
    const first = mountField()
    await first.find('textarea').setValue('直接发出去')
    first.unmount()

    const second = mountField()
    await vi.waitFor(() => expect(second.find('textarea').element.value).toBe('直接发出去'))
    api.saveComment.mockReset().mockResolvedValue({ code: 0 })
    useUserStore().setLoggedIn()

    await second.findAll('button').find(b => b.text() === '提交').trigger('click')

    await vi.waitFor(() => expect(second.find('[data-draft-hint]').exists()).toBe(false))
    second.unmount()
  })

  // 恢复的草稿不想要了, 可以一键清掉, 不用一个字一个字删
  it('恢复的草稿可以一键清空', async () => {
    const first = mountField()
    await first.find('textarea').setValue('不要了的草稿')
    first.unmount()

    const second = mountField()
    await vi.waitFor(() => expect(second.find('textarea').element.value).toBe('不要了的草稿'))
    await second.find('[data-discard-draft]').trigger('click')

    expect(second.find('textarea').element.value).toBe('')
    expect(second.find('[data-draft-hint]').exists()).toBe(false)

    second.unmount()
    const third = mountField()
    expect(third.find('textarea').element.value).toBe('')
    third.unmount()
  })

  it('回复框的草稿和正文框互不覆盖', async () => {
    const root = mountField()
    await root.find('textarea').setValue('正文草稿')
    root.unmount()

    const reply = mountField({ nickname: '小明', replyUserId: 2, parentId: 5 })
    // 正文框的草稿不能出现在回复框里
    expect(reply.find('textarea').element.value).toBe('')
    expect(reply.find('[data-draft-hint]').exists()).toBe(false)
    await reply.find('textarea').setValue('回复草稿')
    reply.unmount()

    const rootAgain = mountField()
    await vi.waitFor(() => expect(rootAgain.find('textarea').element.value).toBe('正文草稿'))

    const replyAgain = mountField({ nickname: '小明', replyUserId: 2, parentId: 5 })
    await vi.waitFor(() => expect(replyAgain.find('textarea').element.value).toBe('回复草稿'))

    rootAgain.unmount()
    replyAgain.unmount()
  })

  it('提交成功后清掉草稿, 不会再恢复', async () => {
    api.saveComment.mockReset().mockResolvedValue({ code: 0 })
    useUserStore().userInfo = { id: 1, nickname: '我' }
    useUserStore().setLoggedIn()

    const first = mountField()
    await first.find('textarea').setValue('会成功发出的评论')
    await first.findAll('button').find(b => /提交/.test(b.text())).trigger('click')
    await vi.waitFor(() => expect(api.saveComment).toHaveBeenCalled())
    first.unmount()

    const second = mountField()
    await vi.waitFor(() => expect(second.find('[data-draft-hint]').exists()).toBe(false))
    expect(second.find('textarea').element.value).toBe('')
    second.unmount()
  })
})
