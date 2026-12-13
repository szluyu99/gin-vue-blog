import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import MessagePage from './index.vue'

// 能力开关: 默认是有后端的动态站, 单条用例切成静态站
const caps = vi.hoisted(() => ({ auth: true, comment: true, reaction: true }))
vi.mock('@/data', async importOriginal => ({ ...await importOriginal(), capabilities: caps }))
function asStatic(fn) {
  Object.assign(caps, { auth: false, comment: false, reaction: false })
  return Promise.resolve().then(fn).finally(() => Object.assign(caps, { auth: true, comment: true, reaction: true }))
}

vi.mock('@/api', () => ({
  default: {
    getMessages: vi.fn(),
    saveMessage: vi.fn(),
  },
}))

// 弹幕组件依赖真实 DOM 尺寸, 用桩替掉并暴露 addDanmu
const addDanmu = vi.fn()
vi.mock('vue-danmaku', () => ({
  default: {
    name: 'VueDanmaku',
    props: ['danmus'],
    setup(_props, { expose }) {
      expose({ addDanmu, hide: vi.fn(), show: vi.fn() })
      return () => null
    },
  },
}))

const messages = [
  { id: 1, nickname: '路人甲', content: '你好', avatar: 'public/uploaded/a.png' },
]

function mountPage() {
  return mount(MessagePage, {
    global: { stubs: { AppFooter: true } },
  })
}

describe('留言板', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    addDanmu.mockClear()
    api.getMessages.mockReset().mockResolvedValue({ code: 0, data: messages })
    api.saveMessage.mockReset().mockResolvedValue({ code: 0 })
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
  })

  // 静态站只展示留言: 没有输入框和表情, 但已有的留言照样滚动
  it('没有留言能力时只读展示', () => asStatic(async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))
    expect(wrapper.find('input[placeholder="说点什么吧？"]').exists()).toBe(false)
    expect(wrapper.find('[data-message-emoji]').exists()).toBe(false)
    expect(wrapper.find('[data-message-readonly]').exists()).toBe(true)
  }))

  it('作者的默认弹幕加上接口返回的留言', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))

    expect(wrapper.vm.danmus[0].nickname).toBe('阵、雨')
    expect(wrapper.vm.danmus[1].nickname).toBe('路人甲')
  })

  it('留言输入框有可访问名称, 手机键盘显示「发送」', () => {
    const wrapper = mountPage()
    const input = wrapper.find('input[placeholder="说点什么吧？"]')
    expect(input.attributes('aria-label')).toBe('留言内容')
    expect(input.attributes('autocomplete')).toBe('off')
    expect(input.attributes('enterkeyhint')).toBe('send')
    // 输入框去掉了浏览器默认 outline, 得自己给焦点环, 否则键盘用户看不到焦点
    expect(input.classes()).toEqual(expect.arrayContaining(['focus:ring-2', 'focus:ring-white/70']))
  })

  // 回归: 首次加载时弹幕区只有作者欢迎语, 和「还没人留言」长得一样
  it('留言加载中给出提示, 加载完消失', async () => {
    let resolve
    api.getMessages.mockReturnValue(new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountPage()
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('留言加载中…')

    resolve({ code: 0, data: messages })
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))
    expect(wrapper.text()).not.toContain('留言加载中…')
  })

  it('接口返回空数据时只保留默认弹幕', async () => {
    api.getMessages.mockResolvedValue({ code: 0, data: null })
    const wrapper = mountPage()
    await vi.waitFor(() => expect(api.getMessages).toHaveBeenCalled())
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.danmus).toHaveLength(1)
  })

  // 加载失败时弹幕里只剩作者欢迎语, 以前只在 console 里报, 页面看起来像没人留言
  it('留言加载失败给出重试, 重试后恢复列表', async () => {
    api.getMessages.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    expect(wrapper.text()).toContain('留言没加载出来')
    expect(wrapper.vm.danmus).toHaveLength(1)

    api.getMessages.mockResolvedValueOnce({ code: 0, data: messages })
    await wrapper.findAll('button').find(b => b.text().includes('点此重试')).trigger('click')
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))

    expect(wrapper.vm.loadError).toBe(false)
    expect(wrapper.text()).not.toContain('留言没加载出来')
  })

  // 重试在途时错误块和「重试中…」都要留着: 请求一开始就清 loadError 的话,
  // 整块立刻消失, 慢请求看起来像没反应
  it('重试在途时保留错误提示和重试中状态', async () => {
    api.getMessages.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(true))

    let resolveRetry
    api.getMessages.mockImplementationOnce(() => new Promise((r) => {
      resolveRetry = r
    }))
    await wrapper.findAll('button').find(b => b.text().includes('点此重试')).trigger('click')

    expect(wrapper.vm.loadError).toBe(true)
    expect(wrapper.text()).toContain('留言没加载出来')
    const retry = wrapper.findAll('button').find(b => b.text().includes('重试中…'))
    expect(retry).toBeTruthy()
    expect(retry.attributes('disabled')).toBeDefined()

    resolveRetry({ code: 0, data: messages })
    await vi.waitFor(() => expect(wrapper.vm.loadError).toBe(false))
  })

  // 草稿直接发出去后, 恢复提示不能还挂在空输入框下面
  it('发送恢复的草稿后不再显示提示', async () => {
    localStorage.setItem('blog-message-draft', '直接发')
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))
    expect(wrapper.find('[data-draft-hint]').exists()).toBe(true)

    await wrapper.vm.send()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-draft-hint]').exists()).toBe(false)
  })

  // 弹幕速度: 慢 / 正常 / 快, 记住选择
  it('弹幕速度可以调节并记住', async () => {
    const wrapper = mountPage()
    const select = wrapper.find('[data-danmaku-speed]')
    expect(select.element.value).toBe('200')

    await select.setValue('320')
    await vi.waitFor(() => expect(localStorage.getItem('blog-message-speed')).toBe('320'))

    const again = mountPage()
    expect(again.find('[data-danmaku-speed]').element.value).toBe('320')
  })

  // 手机输入法打表情不方便, 和评论框一样给一个常用表情入口
  it('留言可以插入表情到光标位置', async () => {
    const wrapper = mountPage()
    const input = wrapper.find('input[aria-label="留言内容"]')
    await input.setValue('好')
    input.element.setSelectionRange(1, 1)

    await wrapper.find('button[aria-label="插入表情"]').trigger('click')
    const emoji = wrapper.findAll('[role="dialog"] button')[0].text()
    await wrapper.findAll('[role="dialog"] button')[0].trigger('click')

    expect(input.element.value).toBe(`好${emoji}`)
    expect(input.element.selectionStart).toBe(1 + emoji.length)
  })

  it('留言输入框长度上限与后端列宽一致', () => {
    const wrapper = mountPage()
    const input = wrapper.find('input[placeholder="说点什么吧？"]')

    expect(input.attributes('maxlength')).toBe('255')
  })

  // 接近 255 字上限时才显示计数
  it('快到字数上限时显示计数', async () => {
    const wrapper = mountPage()
    const input = wrapper.find('input[placeholder="说点什么吧？"]')

    await input.setValue('字'.repeat(200))
    expect(wrapper.find('[data-message-count]').exists()).toBe(false)

    await input.setValue('字'.repeat(220))
    expect(wrapper.find('[data-message-count]').text()).toBe('220 / 255')
  })

  it('内容为空时不发请求', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))

    wrapper.vm.content = '   '
    await wrapper.vm.send()

    expect(api.saveMessage).not.toHaveBeenCalled()
    expect(window.$message.info).toHaveBeenCalled()
  })

  // 中文输入法组词时按回车是在选词, 不能把还没上屏的内容发出去
  it('中文输入法组词回车时不发送', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))

    wrapper.vm.content = '你好'
    await wrapper.vm.send({ isComposing: true })
    await wrapper.vm.send({ keyCode: 229 })

    expect(api.saveMessage).not.toHaveBeenCalled()
    expect(wrapper.vm.content).toBe('你好')
  })

  // 回归: 浏览器实际的选词顺序是 keydown(229/isComposing) → compositionend →
  // keyup(13/isComposing=false)。绑 keyup 时判断已失效, 会把半截留言发出去
  it('组词选词的 Enter 序列不会触发发送', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))
    const input = wrapper.find('input[placeholder="说点什么吧？"]')
    await input.setValue('你好')

    await input.trigger('keydown', { key: 'Enter', isComposing: true, keyCode: 229 })
    await input.trigger('keyup', { key: 'Enter' })

    expect(api.saveMessage).not.toHaveBeenCalled()
    expect(wrapper.vm.content).toBe('你好')
  })

  // 恢复的草稿提示来源, 不想要就一键清掉
  it('恢复的留言草稿可以清空', async () => {
    localStorage.setItem('blog-message-draft', '旧草稿')
    const wrapper = mountPage()
    const input = wrapper.find('input[placeholder="说点什么吧？"]')

    expect(input.element.value).toBe('旧草稿')
    expect(wrapper.find('[data-draft-hint]').exists()).toBe(true)

    await wrapper.find('[data-discard-message-draft]').trigger('click')

    expect(input.element.value).toBe('')
    expect(wrapper.find('[data-draft-hint]').exists()).toBe(false)
    expect(localStorage.getItem('blog-message-draft')).toBeNull()
  })

  // 隐藏弹幕 / 循环播放是个人偏好, 下次进来不该回到默认
  // 写到一半切走 / 刷新不该把留言弄丢
  it('留言草稿会保存, 发送成功后清掉', async () => {
    const first = mountPage()
    await vi.waitFor(() => expect(first.vm.danmus).toHaveLength(2))
    await first.find('input[placeholder="说点什么吧？"]').setValue('半截留言')
    expect(localStorage.getItem('blog-message-draft')).toBe('半截留言')
    first.unmount()

    // 重新进来, 草稿还在
    const second = mountPage()
    expect(second.find('input[placeholder="说点什么吧？"]').element.value).toBe('半截留言')

    // 发送成功后清掉, 下次不该又冒出来
    await second.vm.send()
    await second.vm.$nextTick()
    expect(second.vm.content).toBe('')
    expect(localStorage.getItem('blog-message-draft')).toBeNull()
  })

  it('隐藏弹幕和循环播放的选择会记住', async () => {
    localStorage.setItem('blog-message-hide', '1')
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))

    const [loop, hide] = wrapper.findAll('input[type="checkbox"]')
    expect(hide.element.checked).toBe(true)
    expect(loop.element.checked).toBe(false)

    await loop.setValue(true)
    expect(localStorage.getItem('blog-message-loop')).toBe('1')

    await hide.setValue(false)
    expect(localStorage.getItem('blog-message-hide')).toBe('0')
  })

  it('发送成功后推入弹幕并清空输入框', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))

    wrapper.vm.content = '新留言'
    await wrapper.vm.send()

    expect(api.saveMessage).toHaveBeenCalledWith(expect.objectContaining({ content: '新留言' }))
    expect(addDanmu).toHaveBeenCalled()
    expect(wrapper.vm.content).toBe('')
  })

  // 回归: 以前是裸 await, 失败会留下未捕获的 rejection 且输入框被清空
  it('发送失败时不清空输入框也不推入弹幕', async () => {
    api.saveMessage.mockRejectedValue(new Error('boom'))
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))

    wrapper.vm.content = '发不出去的留言'
    await wrapper.vm.send()

    expect(addDanmu).not.toHaveBeenCalled()
    expect(wrapper.vm.content).toBe('发不出去的留言')
  })

  // 回归: 横幅容器以前少了 banner-overlay, 没有 isolation 层叠上下文,
  // 封面图 (z-index:-2) 被画到根层叠上下文后面, 配好的图一直看不见
  it('横幅容器带 banner-overlay 建立层叠上下文', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))

    const hero = wrapper.find('.hero-height')
    expect(hero.exists()).toBe(true)
    expect(hero.classes()).toContain('banner-overlay')
    // press 风格会把 hero-height 压到 74vh, 留给下面的首页第一篇文章;
    // 留言板下面没有内容, 必须显式退出压矮, 否则封面底下一块空底色
    expect(hero.classes()).toContain('hero-full')
  })

  // 回归: 输入卡片以前是固定 350px, 320px 宽的小屏上左右各被裁掉一截
  it('输入卡片按视口收缩, 最宽 350px', async () => {
    const wrapper = mountPage()
    const card = wrapper.find('[data-message-card]')
    expect(card.classes()).toContain('w-[90vw]')
    expect(card.classes()).toContain('max-w-[350px]')
  })

  it('没有配置留言页封面时用兜底图', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))

    // 兜底图随前端一起发布: 以前是 GitHub raw 外链, 国内网络下首屏加载不出来
    expect(wrapper.vm.coverSrc).toBe('/images/page/message.webp')

    const appStore = useAppStore()
    appStore.page_list = [{ id: 1, label: 'message', cover: '/images/page/custom.jpg' }]
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.coverSrc).toContain('/images/page/custom.jpg')
  })

  it('未登录时用默认头像发送', async () => {
    const wrapper = mountPage()
    await vi.waitFor(() => expect(wrapper.vm.danmus).toHaveLength(2))
    const userStore = useUserStore()

    wrapper.vm.content = '游客留言'
    await wrapper.vm.send()

    expect(api.saveMessage).toHaveBeenCalledWith(expect.objectContaining({ avatar: userStore.avatar }))
  })

  it('发送中连按回车不会重复留言', async () => {
    let resolve
    api.saveMessage.mockImplementation(() => new Promise((r) => {
      resolve = r
    }))
    const wrapper = mountPage()
    const input = wrapper.find('input[placeholder="说点什么吧？"]')
    await input.setValue('你好呀')

    await input.trigger('keydown', { key: 'Enter' })
    await input.trigger('keydown', { key: 'Enter' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(api.saveMessage).toHaveBeenCalledTimes(1)

    resolve({ code: 0 })
    await vi.waitFor(() => expect(addDanmu).toHaveBeenCalledTimes(1))
    expect(wrapper.vm.content).toBe('')
  })

  it('需要审核时只提示审核后可见, 不弹到屏幕上', async () => {
    api.saveMessage.mockResolvedValue({ code: 0, data: { id: 5, is_review: false } })
    const wrapper = mountPage()
    await wrapper.find('input[placeholder="说点什么吧？"]').setValue('等审核的留言')

    await wrapper.find('input[placeholder="说点什么吧？"]').trigger('keydown', { key: 'Enter' })

    await vi.waitFor(() => expect(api.saveMessage).toHaveBeenCalledTimes(1))
    expect(window.$message.info).toHaveBeenCalledWith('留言已提交，审核通过后可见')
    expect(addDanmu).not.toHaveBeenCalled()
    expect(wrapper.vm.content).toBe('')
  })
})
