import { reactive } from 'vue'

/*
桌宠的行为层: 台词怎么选、事件怎么传, 都是纯函数 / 一个很小的事件总线,
和具体形象(皮肤)无关。以后接 Live2D 之类的皮肤, 只换渲染组件, 这里不用动。

事件由页面主动发出(文章页告诉它阅读时长、点赞成功时告诉它一声),
桌宠组件只订阅, 不去翻别的组件的内部状态。
*/

// 皮肤只认这三种状态, 新皮肤至少要把这三种画出来
export const PET_MOODS = ['idle', 'happy', 'sleepy']

export const PET_HIDDEN_KEY = 'desk-pet-hidden'
export const PET_POS_KEY = 'desk-pet-pos'
// 访客自己选的形象 / 是否静音, 只存在本地
export const PET_SKIN_KEY = 'desk-pet-skin'
export const PET_MUTE_KEY = 'desk-pet-muted'

export const PET_SKIN_NAMES = { girl: '看板娘', cat: '小猫', live2d: 'Live2D' }
export const PET_SCALES = { s: 0.8, m: 1, l: 1.25 }
// 自定义台词的上限: 防止后台贴进一大段文章把气泡撑爆
export const PET_LINE_MAX = 60
export const PET_LINES_MAX = 50

/*
把后台配置(config 表里都是字符串)整理成桌宠要用的设置。
非法值一律回落到默认, 老库里没有这些键时就是默认行为。
*/
export function petSettings(config = {}) {
  const c = config ?? {}
  const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)
  const size = pick(c.desk_pet_size, Object.keys(PET_SCALES), 'm')
  const live2dModel = String(c.live2d_model ?? '').trim()
  // Live2D 没配模型地址时不算可选形象, 访客换装也不会轮到它
  const skins = live2dModel ? ['girl', 'cat', 'live2d'] : ['girl', 'cat']
  return {
    enabled: c.is_desk_pet !== 'false',
    skin: pick(c.desk_pet_skin, ['girl', 'cat', 'live2d'], 'girl'),
    skins,
    live2dModel,
    size,
    scale: PET_SCALES[size],
    side: pick(c.desk_pet_side, ['left', 'right'], 'left'),
    mobile: pick(c.desk_pet_mobile, ['collapsed', 'hidden', 'shown'], 'collapsed'),
    lines: parseLines(c.desk_pet_lines),
    hitokoto: c.desk_pet_hitokoto === 'true',
    visitorSkin: c.desk_pet_visitor_skin !== 'false',
  }
}

// 一行一句, 去掉空行, 每句截到 PET_LINE_MAX 个字, 最多 PET_LINES_MAX 句
export function parseLines(raw) {
  return String(raw ?? '')
    .split(/\r?\n/)
    .map(line => [...line.trim()].slice(0, PET_LINE_MAX).join(''))
    .filter(Boolean)
    .slice(0, PET_LINES_MAX)
}

// 换装: 在可选形象里轮到下一个
export function nextSkin(current, skins) {
  const i = skins.indexOf(current)
  return skins[(i + 1) % skins.length]
}

// 最近一次事件; 每次都换一个新对象, 同一种事件连发两次 watch 也能收到
export const petBus = reactive({ event: null })

let seq = 0
export function petEmit(type, payload = {}) {
  petBus.event = { type, payload, id: ++seq }
}

// 0~5 点算深夜: 桌宠犯困, 劝人早睡
export function isLateNight(hour) {
  return hour >= 0 && hour < 5
}

export function greeting(hour, nickname = '') {
  const who = nickname ? `${nickname}，` : ''
  if (isLateNight(hour))
    return { text: `${who}已经 ${hour} 点了…看完这篇就去睡吧`, mood: 'sleepy' }
  if (hour < 11)
    return { text: `${who}早上好！今天也来看看新文章吧`, mood: 'happy' }
  if (hour < 14)
    return { text: `${who}中午好～记得吃饭哦`, mood: 'idle' }
  if (hour < 18)
    return { text: `${who}下午好，来杯咖啡提提神？`, mood: 'idle' }
  return { text: `${who}晚上好，欢迎回来～`, mood: 'idle' }
}

const IDLE_LINES = [
  '拖着我可以换个位置哦',
  '有什么想说的，可以去留言板找我～',
  '右下角能切换主题和深色模式',
  '顶栏的放大镜可以搜索文章',
  '摸摸头……好舒服',
  '今天也要好好学习呀',
]

// 点它时随机说一句; 后台配了自定义台词就只说那些。rand 可注入, 方便测试
export function randomLine(rand = Math.random, custom = []) {
  const lines = custom.length ? custom : IDLE_LINES
  return { text: lines[Math.floor(rand() * lines.length) % lines.length], mood: 'happy' }
}

/*
一言: 首页用的 getOneSentence 会缓存成一句, 桌宠每次点都要新的, 所以单独请求。
接口在部分网络下不通, 3 秒拿不到就放弃, 由调用方退回本地台词。
域名已在前台 CSP 的 connect-src 里。
*/
export async function fetchHitokoto(fetcher = fetch, timeoutMs = 3000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetcher('https://v1.hitokoto.cn?c=i&max_length=40', { signal: ctrl.signal })
    const data = await res.json()
    const text = String(data?.hitokoto ?? '').trim()
    return text || null
  }
  catch {
    return null
  }
  finally {
    clearTimeout(timer)
  }
}

/*
事件 → 台词。返回 null 表示这个事件不说话。
hour 由调用方传进来(不在这里取当前时间), 测试才能固定。
*/
export function lineForEvent(event, hour) {
  if (!event)
    return null
  const { type, payload = {} } = event
  switch (type) {
    case 'article': {
      const minutes = Math.max(1, Number(payload.minutes) || 1)
      if (isLateNight(hour))
        return { text: `这篇要读 ${minutes} 分钟，读完就去睡哦`, mood: 'sleepy' }
      return {
        text: minutes >= 15 ? `这篇有点长，大概 ${minutes} 分钟，泡杯茶慢慢看～` : `这篇大概要读 ${minutes} 分钟～`,
        mood: 'idle',
      }
    }
    case 'finish':
      return { text: '读完啦！觉得不错的话点个赞吧', mood: 'happy' }
    case 'like':
      return { text: '收到你的点赞啦！今天也要开心哦 ♪', mood: 'happy' }
    case 'unlike':
      return { text: '诶…取消了吗', mood: 'idle' }
    case 'comment':
      return { text: '谢谢你的评论～', mood: 'happy' }
    default:
      return null
  }
}

// 位置存的是离左下角的距离, 窗口变小后要夹回可见范围
export function clampPos(pos, viewport, size) {
  const x = Math.min(Math.max(0, Number(pos?.x) || 0), Math.max(0, viewport.w - size.w))
  const y = Math.min(Math.max(0, Number(pos?.y) || 0), Math.max(0, viewport.h - size.h))
  return { x, y }
}

export function loadPos() {
  try {
    const pos = JSON.parse(localStorage.getItem(PET_POS_KEY) ?? 'null')
    return pos && typeof pos === 'object' ? pos : null
  }
  catch {
    return null
  }
}
