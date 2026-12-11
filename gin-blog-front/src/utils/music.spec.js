import { describe, expect, it } from 'vitest'

import { formatDuration, nextTrackIndex, normalizePlaylist, prevTrackIndex, resolveMediaUrl } from './music'

describe('normalizePlaylist', () => {
  it('补全缺省字段并拼上部署前缀', () => {
    const list = normalizePlaylist([
      { src: 'music/a.mp3' },
      { title: ' 夜航 ', artist: ' 演示 ', src: '/music/b.mp3', cover: 'music/b.png' },
    ], '/blog/')

    expect(list).toHaveLength(2)
    expect(list[0]).toEqual({ title: '未命名曲目', artist: '', cover: '', src: '/blog/music/a.mp3' })
    expect(list[1].title).toBe('夜航')
    expect(list[1].artist).toBe('演示')
    expect(list[1].src).toBe('/blog/music/b.mp3')
    expect(list[1].cover).toBe('/blog/music/b.png')
  })

  it('丢掉坏条目、重复地址和危险协议', () => {
    const list = normalizePlaylist([
      null,
      'x',
      { title: '没有地址' },
      { src: 'javascript:alert(1)' },
      { src: 'data:audio/mp3;base64,AAAA' },
      { src: 'music/a.mp3' },
      { src: 'music/a.mp3' },
      { src: 'music/b.mp3', title: 'b' },
    ])

    expect(list.map(x => x.title)).toEqual(['未命名曲目', 'b'])
    expect(list[0].src).toBe('/music/a.mp3')
  })

  it('保留外链地址, 不拼接前缀', () => {
    const list = normalizePlaylist([{ src: 'https://cdn.example.com/a.mp3', title: '外链' }], '/blog/')
    expect(list[0].src).toBe('https://cdn.example.com/a.mp3')
  })

  it('不是数组时返回空', () => {
    expect(normalizePlaylist(null)).toEqual([])
    expect(normalizePlaylist({})).toEqual([])
  })
})

describe('resolveMediaUrl', () => {
  it('拒绝非 http(s) 协议', () => {
    expect(resolveMediaUrl('ftp://x/a.mp3')).toBe('')
    expect(resolveMediaUrl('blob:https://x/1')).toBe('')
    expect(resolveMediaUrl('')).toBe('')
  })
})

describe('formatDuration', () => {
  it('按 m:ss 显示, 非法值回 0:00', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(5.9)).toBe('0:05')
    expect(formatDuration(65)).toBe('1:05')
    expect(formatDuration(3600)).toBe('60:00')
    expect(formatDuration(Number.NaN)).toBe('0:00')
    expect(formatDuration(-1)).toBe('0:00')
  })
})

describe('切歌顺序', () => {
  it('列表循环到头绕回第一首', () => {
    expect(nextTrackIndex(0, 3, 'all')).toBe(1)
    expect(nextTrackIndex(2, 3, 'all')).toBe(0)
  })

  it('单曲循环停在原地', () => {
    expect(nextTrackIndex(1, 3, 'one')).toBe(1)
    expect(prevTrackIndex(1, 3, 'one')).toBe(1)
  })

  it('播完停下: 最后一首没有下一首, 上一首不会绕回末尾', () => {
    expect(nextTrackIndex(2, 3, 'none')).toBe(-1)
    expect(prevTrackIndex(0, 3, 'none')).toBe(0)
  })

  it('空歌单', () => {
    expect(nextTrackIndex(0, 0, 'all')).toBe(-1)
    expect(prevTrackIndex(0, 0, 'all')).toBe(-1)
  })
})
