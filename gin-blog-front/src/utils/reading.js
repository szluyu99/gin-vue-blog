// 阅读时长: 文章详情页一直按「去掉 HTML 标签后 400 字 / 分钟」估算,
// 短文至少 1 分钟。列表卡片也显示这个数, 计算口径收到这里, 免得两处各算一套。
export function readingMinutes(content) {
  const text = String(content ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    // 空格 / 换行不算阅读量, 否则排版用的空白也会把时长推高一档
    .replace(/\s+/g, '')
  return Math.max(1, Math.ceil(text.length / 400))
}

/**
 * 列表卡片用的阅读时长: 后端会按完整正文算好 reading_minutes,
 * 列表里的 content 只有开头摘要, 不能直接拿它算。旧接口没有该字段时退回本地计算。
 * @param {{content?: string, reading_minutes?: number}} article
 */
export function articleReadingMinutes(article) {
  return article?.reading_minutes || readingMinutes(article?.content)
}
