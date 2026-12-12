/*
评论 / 回复的时间显示

一周内用「刚刚 / N 分钟前 / N 小时前 / 昨天 / N 天前」, 更早的显示日期。
时间戳由后端带时区给出, 这里只做差值; 传入非法值时退回空串, 由调用方决定怎么兜底。
*/

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

function pad(value) {
  return String(value).padStart(2, '0')
}

export function relativeTime(input, now = Date.now()) {
  const time = new Date(input).getTime()
  if (!Number.isFinite(time)) {
    return ''
  }
  const diff = now - time
  // 客户端时钟比服务器慢时会出现「未来」, 当成刚刚, 不显示负数
  if (diff < MINUTE) {
    return '刚刚'
  }
  if (diff < HOUR) {
    return `${Math.floor(diff / MINUTE)} 分钟前`
  }
  if (diff < DAY) {
    return `${Math.floor(diff / HOUR)} 小时前`
  }
  if (diff < 2 * DAY) {
    return '昨天'
  }
  if (diff < 7 * DAY) {
    return `${Math.floor(diff / DAY)} 天前`
  }
  const date = new Date(time)
  const current = new Date(now)
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return date.getFullYear() === current.getFullYear()
    ? day
    : `${date.getFullYear()}-${day}`
}
