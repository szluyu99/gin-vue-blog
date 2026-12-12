import { computed, ref } from 'vue'

/*
把文章念出来: 用浏览器自带的 SpeechSynthesis, 不引任何服务, 也不发请求。
静态版同样能用, 所以放在前台共用的 composable 里。
*/

// 有些浏览器 (尤其是桌面 Linux 的旧版本) 没有语音合成, 按钮就不该出现
export function speechSupported() {
  return typeof window !== 'undefined'
    && typeof window.speechSynthesis !== 'undefined'
    && typeof window.SpeechSynthesisUtterance === 'function'
}

// 一段话太长了 Chrome 会中途丢掉后半截, 按句号切成小段依次读
export function splitForSpeech(text, max = 120) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) {
    return []
  }
  // 不用 lookbehind, 老 Safari 直接语法错误
  const sentences = clean.match(/[^。！？!?；;]+[。！？!?；;]?/g) ?? [clean]
  const chunks = []
  let current = ''
  for (const raw of sentences) {
    const sentence = raw.trim()
    if (!sentence) {
      continue
    }
    // 没有标点的长句 (英文 / 代码残留) 按固定长度硬切
    if (sentence.length > max) {
      if (current) {
        chunks.push(current)
        current = ''
      }
      for (let i = 0; i < sentence.length; i += max) {
        chunks.push(sentence.slice(i, i + max))
      }
      continue
    }
    if (current && current.length + sentence.length > max) {
      chunks.push(current)
      current = ''
    }
    current += sentence
  }
  if (current) {
    chunks.push(current)
  }
  return chunks
}

// 正文是渲染后的 HTML: 代码块和图片不念, 段落结尾补个停顿
export function htmlToSpeechText(html) {
  return String(html ?? '')
    .replace(/<(?:script|style|pre|code|figure|svg|table|mjx-container)[^>]*>[\s\S]*?<\/(?:script|style|pre|code|figure|svg|table|mjx-container)>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(?:p|h[1-6]|li|blockquote|div)>/gi, '。')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, '\'')
    .replace(/\s+/g, ' ')
    .trim()
}

function pickChineseVoice(synth) {
  try {
    const voices = synth.getVoices?.() ?? []
    return voices.find(voice => /^zh/i.test(voice.lang ?? '')) ?? null
  }
  catch {
    return null
  }
}

/**
 * 朗读一段文本, 返回控制状态。
 * textGetter 可以是字符串或函数 —— 文章内容可能在组件挂载后才加载好。
 */
export function useSpeech(textGetter, max = 120, rate = 1) {
  const supported = speechSupported()
  const speaking = ref(false)
  const current = ref(-1)
  const total = ref(0)
  // 中途停止 / 卸载后, 已经在队列里的 onend 不能再续下一段
  let cancelled = false

  const progress = computed(() => (total.value ? Math.min(current.value + 1, total.value) : 0))

  function finish() {
    speaking.value = false
    current.value = -1
  }

  function speakAt(chunks, index) {
    if (cancelled || index >= chunks.length) {
      finish()
      return
    }
    current.value = index
    const utterance = new window.SpeechSynthesisUtterance(chunks[index])
    utterance.lang = 'zh-CN'
    // 语速可以传函数: 设置面板改了之后, 下一次开始朗读就用新值
    const preferred = typeof rate === 'function' ? rate() : rate
    utterance.rate = Math.min(2, Math.max(0.5, Number(preferred) || 1))
    const voice = pickChineseVoice(window.speechSynthesis)
    if (voice) {
      utterance.voice = voice
    }
    utterance.onend = () => {
      // 用户中途点了停止: cancelled 已经置位, 不再往下读
      if (!cancelled) {
        speakAt(chunks, index + 1)
      }
    }
    // 某些平台合成失败只会走 error, 不结束的话按钮会一直卡在「停止朗读」
    utterance.onerror = () => {
      if (!cancelled) {
        finish()
      }
    }
    try {
      window.speechSynthesis.speak(utterance)
    }
    catch {
      finish()
    }
  }

  // 返回是否真的开始读了 (正文为空时返回 false, 由调用方决定提示什么)
  function start() {
    if (!supported) {
      return false
    }
    const text = typeof textGetter === 'function' ? textGetter() : textGetter
    const chunks = splitForSpeech(text, max)
    if (!chunks.length) {
      return false
    }
    // 上一轮还没结束就重新开始: 先清掉旧队列
    stop()
    cancelled = false
    speaking.value = true
    total.value = chunks.length
    current.value = 0
    speakAt(chunks, 0)
    return true
  }

  function stop() {
    cancelled = true
    try {
      window.speechSynthesis?.cancel?.()
    }
    catch {}
    finish()
  }

  return { supported, speaking, current, total, progress, start, stop }
}
