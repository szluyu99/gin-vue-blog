/*
纯文本 / 地址类的小工具。

单独成文件是为了不把 DOMPurify 带进首屏: AppHeader 只用 decodeHtml 把
通知里的 HTML 实体还原成文字, 而 DOMPurify 有 17KB gzip, 挂在 main 布局的
依赖链上会让每个页面都先下载它。富文本消毒仍在 utils/sanitize.js。
*/

/*
用户填写的个人网站等外部地址

后端已经只接受 http(s), 这里再挡一次: 老数据里可能留着 javascript: / data:,
它们会被直接拼到 <a href> 上, 读者点一下就执行脚本。
返回空字符串时模板里不要把值写进 href。
*/
export function safeUrl(raw) {
  if (typeof raw !== 'string') {
    return ''
  }
  const url = raw.trim()
  if (!/^https?:\/\//i.test(url)) {
    return ''
  }
  return url
}

/*
把后端存成 HTML 实体的文本还原成字面量

留言/评论在入库前做了 HTMLEscapeString(存 'I&#39;m &lt;ok&gt;' 这种),
用 v-html 渲染的评论区显示正常; 但弹幕、通知、后台列表是按纯文本插值的,
会原样显示成 I&#39;m &lt;ok&gt;。这里只用于文本插值, 还原后仍然是文本, 不会变成 HTML。
*/
export function decodeHtml(str) {
  if (!str) {
    return ''
  }
  const el = document.createElement('textarea')
  el.innerHTML = String(str)
  return el.value
}
