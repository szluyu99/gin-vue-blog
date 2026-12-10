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
