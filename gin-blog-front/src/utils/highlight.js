// 搜索结果高亮: 先把文本整体转义, 再把关键字包进 <mark>, 避免把文章标题里的
// HTML 直接塞回页面造成 XSS。
const ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\'': '&#39;',
}

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ESCAPE_MAP[c])
}

export function highlightText(text, keyword) {
  const safe = escapeHtml(text)
  const kw = String(keyword ?? '').trim()
  if (!kw) {
    return safe
  }

  // 关键字也先转义再转成正则: 用户输入 . * ( 之类不能被当成正则元字符
  const pattern = escapeHtml(kw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return safe.replace(
    new RegExp(pattern, 'gi'),
    match => `<mark class="bg-yellow-200 px-0.5 text-inherit">${match}</mark>`,
  )
}
