import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { clampPos, greeting, isLateNight, lineForEvent, loadPos, PET_MOODS, PET_POS_KEY, petBus, petEmit, randomLine } from './pet'

describe('桌宠行为层', () => {
  it('深夜是 0~4 点', () => {
    expect(isLateNight(0)).toBe(true)
    expect(isLateNight(4)).toBe(true)
    expect(isLateNight(5)).toBe(false)
    expect(isLateNight(23)).toBe(false)
  })

  it('按时段打招呼, 深夜犯困并带上昵称', () => {
    expect(greeting(1, '小明')).toEqual({ text: '小明，已经 1 点了…看完这篇就去睡吧', mood: 'sleepy' })
    expect(greeting(8).mood).toBe('happy')
    expect(greeting(8).text).not.toContain('，早上好') // 没昵称时不出现孤零零的逗号
    expect(greeting(20).text).toContain('晚上好')
  })

  it('文章事件按阅读时长说话, 长文和深夜换台词', () => {
    expect(lineForEvent({ type: 'article', payload: { minutes: 3 } }, 10).text).toBe('这篇大概要读 3 分钟～')
    expect(lineForEvent({ type: 'article', payload: { minutes: 20 } }, 10).text).toContain('有点长')
    expect(lineForEvent({ type: 'article', payload: { minutes: 3 } }, 2).mood).toBe('sleepy')
    // 异常值按 1 分钟算, 不会说出「0 分钟」「NaN 分钟」
    expect(lineForEvent({ type: 'article', payload: { minutes: 'x' } }, 10).text).toContain('1 分钟')
  })

  it('点赞 / 读完 / 评论都开心, 未知事件不说话', () => {
    for (const type of ['like', 'finish', 'comment'])
      expect(lineForEvent({ type }, 10).mood).toBe('happy')
    expect(lineForEvent({ type: 'nope' }, 10)).toBeNull()
    expect(lineForEvent(null, 10)).toBeNull()
  })

  it('所有台词的表情都是皮肤认识的', () => {
    const lines = [
      ...[0, 8, 12, 15, 20].map(h => greeting(h)),
      ...['article', 'finish', 'like', 'unlike', 'comment'].map(type => lineForEvent({ type, payload: { minutes: 5 } }, 10)),
      randomLine(() => 0),
      randomLine(() => 0.999),
    ]
    for (const line of lines)
      expect(PET_MOODS).toContain(line.mood)
  })

  it('同一种事件连发两次也是新对象, watch 能收到', () => {
    petEmit('like')
    const first = petBus.event
    petEmit('like')
    expect(petBus.event).not.toBe(first)
    expect(petBus.event.id).toBeGreaterThan(first.id)
  })

  it('位置夹回窗口内', () => {
    const viewport = { w: 800, h: 600 }
    const size = { w: 100, h: 150 }
    expect(clampPos({ x: -20, y: 9999 }, viewport, size)).toEqual({ x: 0, y: 450 })
    expect(clampPos({ x: 750, y: 10 }, viewport, size)).toEqual({ x: 700, y: 10 })
    expect(clampPos(null, viewport, size)).toEqual({ x: 0, y: 0 })
  })

  describe('读取保存的位置', () => {
    beforeEach(() => localStorage.clear())
    afterEach(() => localStorage.clear())

    it('坏数据当作没存过', () => {
      expect(loadPos()).toBeNull()
      localStorage.setItem(PET_POS_KEY, '{bad json')
      expect(loadPos()).toBeNull()
      localStorage.setItem(PET_POS_KEY, '"str"')
      expect(loadPos()).toBeNull()
      localStorage.setItem(PET_POS_KEY, JSON.stringify({ x: 30, y: 40 }))
      expect(loadPos()).toEqual({ x: 30, y: 40 })
    })
  })
})
