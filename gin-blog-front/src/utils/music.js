/*
音乐播放器的纯逻辑

歌单放在 public/music/playlist.json, 站长把音频也放进这个目录即可, 不需要后端。
没配歌单 / 歌单为空时播放器完全不出现, 不会多一个点不开的按钮。

src 只接受站内相对路径或 http(s) 地址: javascript: / data: 一律丢掉,
歌单是站长自己写的, 但也不该因为一个手滑的地址把页面弄坏。
*/

const MAX_TRACKS = 50
const MAX_TITLE = 80
const MAX_ARTIST = 60

function cleanText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

// 把站内相对地址拼到部署前缀后面 (GitHub Pages 部署在子路径下也要能找到文件)
export function resolveMediaUrl(value, base = '/') {
  const src = cleanText(value, 2048)
  if (!src) {
    return ''
  }
  if (/^https?:\/\//i.test(src)) {
    return src
  }
  // 其它协议 (javascript: / data: / blob:) 不接受
  if (/^[a-z][\w+.-]*:/i.test(src)) {
    return ''
  }
  try {
    const root = new URL(base || '/', 'https://music.invalid/')
    const url = new URL(src.replace(/^\/+/, ''), root)
    return url.href.replace('https://music.invalid', '')
  }
  catch {
    return ''
  }
}

// 过滤掉坏条目、去重、截断; 返回播放器直接可用的结构
export function normalizePlaylist(raw, base = '/') {
  if (!Array.isArray(raw)) {
    return []
  }
  const seen = new Set()
  const list = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const src = resolveMediaUrl(item.src, base)
    if (!src || seen.has(src)) {
      continue
    }
    seen.add(src)
    const cover = resolveMediaUrl(item.cover, base)
    list.push({
      title: cleanText(item.title, MAX_TITLE) || '未命名曲目',
      artist: cleanText(item.artist, MAX_ARTIST),
      cover: /^https?:\/\//i.test(cover) || cover.startsWith('/') ? cover : '',
      src,
    })
    if (list.length >= MAX_TRACKS) {
      break
    }
  }
  return list
}

// 秒数 -> m:ss; 还没拿到时长时显示 0:00
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00'
  }
  const total = Math.floor(seconds)
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

/*
算下一首 / 上一首

repeat: 'all' 列表循环 / 'one' 单曲循环 / 'none' 播完停下
返回 -1 表示没有下一首 (repeat='none' 且已在最后一首)
*/
export function nextTrackIndex(index, length, repeat) {
  if (length <= 0) {
    return -1
  }
  if (repeat === 'one') {
    return index
  }
  const next = index + 1
  if (next < length) {
    return next
  }
  return repeat === 'none' ? -1 : 0
}

export function prevTrackIndex(index, length, repeat) {
  if (length <= 0) {
    return -1
  }
  if (repeat === 'one') {
    return index
  }
  const prev = index - 1
  if (prev >= 0) {
    return prev
  }
  return repeat === 'none' ? 0 : length - 1
}
