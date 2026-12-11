import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clampPos, fetchHitokoto, greeting, isLateNight, lineForEvent, loadPos, loadSettings, nextSkin, pageLine, parseLines, PET_LINE_MAX, PET_LINES_MAX, PET_MOODS, PET_POS_KEY, petBus, petEmit, petSettings, randomLine, saveSettings } from './pet'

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

  it('点赞 / 读完 / 评论 / 开始放歌都开心, 未知事件不说话', () => {
    for (const type of ['like', 'finish', 'comment', 'music'])
      expect(lineForEvent({ type }, 10).mood).toBe('happy')
    expect(lineForEvent({ type: 'nope' }, 10)).toBeNull()
    expect(lineForEvent(null, 10)).toBeNull()
  })

  it('所有台词的表情都是皮肤认识的', () => {
    const lines = [
      ...[0, 8, 12, 15, 20].map(h => greeting(h)),
      ...['article', 'finish', 'like', 'unlike', 'comment', 'music'].map(type => lineForEvent({ type, payload: { minutes: 5 } }, 10)),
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

  describe('后台配置', () => {
    it('老库里没有这些键时全是默认值', () => {
      expect(petSettings({})).toEqual({
        enabled: true,
        skin: 'girl',
        skins: ['girl', 'cat', 'ghost'],
        live2dModel: '',
        size: 'm',
        scale: 1,
        side: 'left',
        mobile: 'collapsed',
        lines: [],
        hitokoto: false,
        visitorSkin: true,
      })
      expect(petSettings(null).enabled).toBe(true)
    })

    it('非法值回落到默认, 配了模型地址 Live2D 才可选', () => {
      const s = petSettings({ desk_pet_size: 'xl', desk_pet_side: 'top', desk_pet_mobile: 'x', desk_pet_skin: 'dragon' })
      expect([s.size, s.side, s.mobile, s.skin]).toEqual(['m', 'left', 'collapsed', 'girl'])

      const l = petSettings({ desk_pet_size: 'l', desk_pet_skin: 'live2d', live2d_model: ' /live2d/a.model3.json ', desk_pet_visitor_skin: 'false', desk_pet_hitokoto: 'true' })
      expect(l.scale).toBe(1.25)
      expect(l.skins).toEqual(['girl', 'cat', 'ghost', 'live2d'])
      expect(l.live2dModel).toBe('/live2d/a.model3.json')
      expect(l.visitorSkin).toBe(false)
      expect(l.hitokoto).toBe(true)
    })

    it('自定义台词: 去空行、按字截断、限制条数', () => {
      expect(parseLines('  第一句 \r\n\n第二句\n   ')).toEqual(['第一句', '第二句'])
      expect(parseLines(undefined)).toEqual([])
      const long = '字'.repeat(PET_LINE_MAX + 10)
      expect(parseLines(long)[0]).toHaveLength(PET_LINE_MAX)
      // 按字符截断, 不会把 emoji 切成半个
      expect(parseLines('😀'.repeat(PET_LINE_MAX + 1))[0]).toBe('😀'.repeat(PET_LINE_MAX))
      expect(parseLines(Array.from({ length: 80 }, (_, i) => `第${i}句`).join('\n'))).toHaveLength(PET_LINES_MAX)
    })

    it('配了自定义台词就只说它们', () => {
      expect(randomLine(() => 0.99, ['只有这句']).text).toBe('只有这句')
      expect(randomLine(() => 0, []).text).not.toBe('')
    })

    it('换装按可选形象轮换, 不认识的从头开始', () => {
      expect(nextSkin('girl', ['girl', 'cat'])).toBe('cat')
      expect(nextSkin('cat', ['girl', 'cat'])).toBe('girl')
      expect(nextSkin('live2d', ['girl', 'cat'])).toBe('girl')
    })
  })

  describe('一言', () => {
    it('取到就返回, 空内容 / 出错 / 超时都返回 null', async () => {
      const ok = vi.fn().mockResolvedValue({ json: async () => ({ hitokoto: ' 一句话 ' }) })
      await expect(fetchHitokoto(ok)).resolves.toBe('一句话')
      expect(ok.mock.calls[0][0]).toContain('v1.hitokoto.cn')

      await expect(fetchHitokoto(vi.fn().mockResolvedValue({ json: async () => ({}) }))).resolves.toBeNull()
      await expect(fetchHitokoto(vi.fn().mockRejectedValue(new Error('net')))).resolves.toBeNull()

      // 一直不返回的请求会被中止
      const hang = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
      await expect(fetchHitokoto(hang, 10)).resolves.toBeNull()
    })
  })
})

describe('页面感知台词', () => {
  it('认识有专属台词的页面, 文章 / 首页 / 不认识的页面都不插嘴', () => {
    for (const name of ['MessageBoard', 'Link', 'Archive', 'Album', 'About', 'Talk', 'Search', 'Category', 'Tag'])
      expect(pageLine(name)?.mood).toBeDefined()
    for (const name of [undefined, '', 'Home', 'Article', 'NoSuchPage'])
      expect(pageLine(name)).toBeNull()
    expect(PET_MOODS).toContain(pageLine('Link').mood)
  })
})

describe('本地存储不可用', () => {
  afterEach(() => vi.restoreAllMocks())

  it('读写出错时不抛异常: 读位置当作没存过, 写偏好静默失败', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    expect(loadPos()).toBeNull()
    vi.restoreAllMocks()

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(() => saveSettings({ skin: 'cat' })).not.toThrow()

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    expect(loadSettings()).toEqual({})
  })
})
