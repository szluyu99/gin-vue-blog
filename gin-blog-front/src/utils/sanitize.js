import DOMPurify from 'dompurify'

/*
富文本渲染前的消毒

文章正文、关于我、评论都是 markdown 渲染成 HTML 后用 v-html 塞进页面的。
marked 不做任何过滤: 正文里写一个 <img src=x onerror=...> 就会在读者浏览器里执行。
后台是同一套账号体系, 评论里带脚本等于能偷走管理员的 token。

这里统一走 DOMPurify, 默认配置会去掉 <script>、事件属性和 javascript: 链接。
*/

// 文章里的外链一般会带 target=_blank, 补上 rel 防止反向 tabnabbing
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName !== 'A') {
    return
  }

  // 正文里指向别的站点的链接原来在当前标签页直接跳走, 读者读完一半的页面
  // 连返回都找不到位置; 统一在新窗口打开。作者显式写了 target 的保持原样
  const href = node.getAttribute('href') ?? ''
  if (/^(?:https?:)?\/\//i.test(href) && !node.hasAttribute('target')) {
    try {
      if (new URL(href, window.location.href).origin !== window.location.origin) {
        node.setAttribute('target', '_blank')
      }
    }
    catch {
      // 解析不了的地址交给 DOMPurify 的默认规则, 这里不额外处理
    }
  }

  if (node.getAttribute('target') === '_blank') {
    node.setAttribute('rel', 'noopener noreferrer')
  }
})

export function sanitizeHtml(html) {
  if (!html) {
    return ''
  }
  // ADD_ATTR target: markdown 里写的 target=_blank 默认会被去掉, 这里保留并由上面的钩子补 rel
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target'] })
}
