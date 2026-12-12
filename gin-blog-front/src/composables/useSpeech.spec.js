import { afterEach, describe, expect, it, vi } from 'vitest'

import { htmlToSpeechText, speechSupported, splitForSpeech, useSpeech } from './useSpeech'

// 最小的语音合成桩: 记下每段文本, 再手动触发 onend 模拟读完
function installSpeech() {
  const spoken = []
  const cancel = vi.fn()
  class Utterance {
    constructor(text) {
      this.text = text
    }
  }
  const speak = vi.fn((utterance) => {
    spoken.push(utterance)
  })
  window.speechSynthesis = { speak, cancel, getVoices: () => [] }
  window.SpeechSynthesisUtterance = Utterance
  return { spoken, speak, cancel }
}

afterEach(() => {
  delete window.speechSynthesis
  delete window.SpeechSynthesisUtterance
})

describe('朗读文本处理', () => {
  it('按句号切段, 每段不超过上限', () => {
    const chunks = splitForSpeech('第一句话。第二句话！第三句话？', 8)
    expect(chunks).toEqual(['第一句话。', '第二句话！', '第三句话？'])
  })

  it('短句会合并到一段里, 不是一句一段', () => {
    const chunks = splitForSpeech('短句。又一句。再来一句。', 30)
    expect(chunks).toEqual(['短句。又一句。再来一句。'])
  })

  it('没有标点的长句按长度硬切, 不整段丢给合成器', () => {
    const chunks = splitForSpeech('a'.repeat(25), 10)
    expect(chunks).toHaveLength(3)
    expect(chunks.join('')).toBe('a'.repeat(25))
  })

  it('空内容返回空数组', () => {
    expect(splitForSpeech('')).toEqual([])
    expect(splitForSpeech(undefined)).toEqual([])
    expect(splitForSpeech('   ')).toEqual([])
  })

  // 数学公式由 MathJax 渲染成 mjx-container, 里面是排版用的节点和公式源码,
  // 念出来只会是噪音
  it('正文里的数学公式不参与朗读', () => {
    const text = htmlToSpeechText('<p>前文</p><mjx-container class="MathJax">E=mc2</mjx-container><p>后文</p>')
    expect(text).toBe('前文。 后文。')
    expect(text).not.toContain('E=mc2')
  })

  it('正文 HTML 去掉代码 / 表格 / 标签, 段落之间补停顿', () => {
    const text = htmlToSpeechText('<p>第一段</p><pre><code>const a = 1</code></pre><p>第二&nbsp;段</p>')
    expect(text).toBe('第一段。 第二 段。')
    expect(text).not.toContain('const')
  })
})

describe('useSpeech', () => {
  it('开始朗读并把整段交给合成器, 可以随时停止', () => {
    const { spoken, speak } = installSpeech()
    const speech = useSpeech('第一句。第二句。第三句。')

    expect(speechSupported()).toBe(true)
    expect(speech.start()).toBe(true)
    expect(speech.speaking.value).toBe(true)
    expect(speech.total.value).toBe(1)
    expect(speak).toHaveBeenCalledTimes(1)
    expect(spoken[0].text).toBe('第一句。第二句。第三句。')

    speech.stop()
    expect(speech.speaking.value).toBe(false)
  })

  it('多段时读完自动续下一段', () => {
    const { spoken } = installSpeech()
    const speech = useSpeech('第一段。第二段。', 4)

    speech.start()
    expect(speech.total.value).toBe(2)
    expect(speech.progress.value).toBe(1)
    spoken[0].onend()
    expect(speech.progress.value).toBe(2)
    expect(spoken[1].text).toBe('第二段。')
    spoken[1].onend()
    expect(speech.speaking.value).toBe(false)
  })

  // 语速来自设置面板: 可以直接传数字, 也可以传函数, 开始朗读时取值
  it('按设置的语速朗读', () => {
    const { spoken } = installSpeech()
    const speech = useSpeech('内容。', 120, () => 1.2)

    speech.start()
    expect(spoken[0].rate).toBe(1.2)
  })

  it('语速超出范围会被夹到可用区间', () => {
    const { spoken } = installSpeech()
    useSpeech('内容。', 120, 9).start()
    expect(spoken[0].rate).toBe(2)
  })

  it('停止后不再继续, 并清掉浏览器里的队列', () => {
    const { spoken, cancel } = installSpeech()
    const speech = useSpeech('第一段。第二段。', 4)

    speech.start()
    speech.stop()
    expect(cancel).toHaveBeenCalled()
    // 停止后旧的 onend 迟到也不能再触发下一段
    spoken[0].onend()
    expect(spoken).toHaveLength(1)
    expect(speech.speaking.value).toBe(false)
  })

  it('正文为空时不开始也不报错', () => {
    installSpeech()
    const speech = useSpeech('')
    expect(speech.start()).toBe(false)
    expect(speech.speaking.value).toBe(false)
  })

  it('没有语音合成时不支持', () => {
    expect(speechSupported()).toBe(false)
    const speech = useSpeech('有内容')
    expect(speech.supported).toBe(false)
    expect(speech.start()).toBe(false)
  })

  it('合成失败会结束播放, 不会卡在停止按钮上', () => {
    const { spoken } = installSpeech()
    const speech = useSpeech('内容。')
    speech.start()
    spoken[0].onerror()
    expect(speech.speaking.value).toBe(false)
  })
})
