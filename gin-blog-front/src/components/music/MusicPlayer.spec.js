import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { petEmit } from '@/utils/pet'

import MusicPlayer from './MusicPlayer.vue'

vi.mock('@/utils/pet', () => ({ petEmit: vi.fn() }))

function mockFetch(list, ok = true) {
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok,
    json: async () => list,
  })
}

async function mountPlayer() {
  const wrapper = mount(MusicPlayer)
  await flushPromises()
  return wrapper
}

describe('音乐播放器', () => {
  beforeEach(() => {
    localStorage.clear()
    petEmit.mockClear()
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue()
    vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    delete globalThis.fetch
  })

  it('没有歌单/歌单为空/接口失败时完全不渲染', async () => {
    mockFetch([])
    let wrapper = await mountPlayer()
    expect(wrapper.find('.music-fab').exists()).toBe(false)

    mockFetch([], false)
    wrapper = await mountPlayer()
    expect(wrapper.find('.music-fab').exists()).toBe(false)

    mockFetch(null)
    wrapper = await mountPlayer()
    expect(wrapper.find('.music-fab').exists()).toBe(false)
  })

  it('有歌单时出现按钮, 点开后显示曲目并可以切歌', async () => {
    mockFetch([
      { title: '第一首', artist: '歌手 A', src: 'music/a.mp3' },
      { title: '第二首', src: 'music/b.mp3' },
    ])
    const wrapper = await mountPlayer()

    const fab = wrapper.find('.music-fab')
    expect(fab.exists()).toBe(true)
    expect(wrapper.find('[role="region"]').exists()).toBe(false)

    await fab.trigger('click')
    const panel = wrapper.find('[role="region"]')
    expect(panel.exists()).toBe(true)
    expect(panel.text()).toContain('第一首')
    expect(panel.text()).toContain('歌手 A')

    await wrapper.findAll('button').find(b => b.attributes('title') === '下一首').trigger('click')
    expect(panel.text()).toContain('第二首')
    expect(localStorage.getItem('gvb-music-index')).toBe('1')
  })

  it('点播放会调用 audio.play, 再点变成暂停', async () => {
    mockFetch([{ title: 'A', src: 'music/a.mp3' }])
    const wrapper = await mountPlayer()
    await wrapper.find('.music-fab').trigger('click')

    const playBtn = wrapper.findAll('button').find(b => b.attributes('title') === '播放')
    await playBtn.trigger('click')
    await flushPromises()
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalled()
    // 播放中按钮变成暂停, 并出现小频谱; 桌宠收到一次「开始放歌」
    expect(wrapper.findAll('button').some(b => b.attributes('title') === '暂停')).toBe(true)
    expect(wrapper.find('.music-eq').exists()).toBe(true)
    expect(petEmit).toHaveBeenCalledWith('music')

    // 暂停后再播不重复通知桌宠
    await wrapper.findAll('button').find(b => b.attributes('title') === '暂停').trigger('click')
    expect(wrapper.find('.music-eq').exists()).toBe(false)
    await wrapper.findAll('button').find(b => b.attributes('title') === '播放').trigger('click')
    await flushPromises()
    expect(petEmit).toHaveBeenCalledTimes(1)
  })

  it('播放模式按 列表循环 → 单曲循环 → 播完即停 轮换并记住', async () => {
    mockFetch([{ title: 'A', src: 'music/a.mp3' }])
    const wrapper = await mountPlayer()
    await wrapper.find('.music-fab').trigger('click')

    const modeBtn = () => wrapper.findAll('button').find(b => (b.attributes('title') || '').includes('循环') || b.attributes('title') === '播完即停')
    expect(modeBtn().attributes('title')).toBe('列表循环')
    await modeBtn().trigger('click')
    expect(modeBtn().attributes('title')).toBe('单曲循环')
    await modeBtn().trigger('click')
    expect(modeBtn().attributes('title')).toBe('播完即停')
    expect(localStorage.getItem('gvb-music-repeat')).toBe('none')
  })

  it('拖动进度条会更新显示的当前时间', async () => {
    mockFetch([{ title: 'A', src: 'music/a.mp3' }])
    const wrapper = await mountPlayer()
    await wrapper.find('.music-fab').trigger('click')

    const bar = wrapper.find('input[aria-label="播放进度"]')
    // jsdom 里音频没有真实时长, 手动给最大值, 模拟已经加载出 duration
    bar.element.max = '120'
    await bar.setValue('65')
    expect(wrapper.find('[role="region"]').text()).toContain('1:05')
  })

  it('记住上次的音量和曲目索引', async () => {
    localStorage.setItem('gvb-music-volume', '50')
    mockFetch([
      { title: 'A', src: 'music/a.mp3' },
      { title: 'B', src: 'music/b.mp3' },
    ])
    localStorage.setItem('gvb-music-index', '1')
    const wrapper = await mountPlayer()
    await wrapper.find('.music-fab').trigger('click')

    expect(wrapper.find('input[aria-label="音量"]').element.value).toBe('50')
    expect(wrapper.find('[role="region"]').text()).toContain('B')
  })
})
