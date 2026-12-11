/**
 * 把文本写进剪贴板
 *
 * navigator.clipboard 只在安全上下文(https / localhost)里存在, 用局域网 IP
 * 走 http 打开时是 undefined —— 联调 / 内网部署很常见, 所以退回 execCommand。
 * execCommand('copy') 已废弃但所有浏览器都还支持, 且不要求安全上下文。
 *
 * 复制链接、复制代码块共用这一份实现: 以前每个调用方各写一遍, 只有
 * 代码块和文章版权做了兜底, 评论 / 分享在 http 下只能提示用户手动复制。
 *
 * @param {string} text
 * @returns {Promise<void>} 复制失败时 reject
 */
export async function copyText(text) {
  const value = String(text ?? '')

  if (navigator.clipboard?.writeText) {
    try {
      return await navigator.clipboard.writeText(value)
    }
    catch (err) {
      // 安全上下文里也可能被权限策略拒掉(比如页面没聚焦), 别直接判死, 继续走兜底
      console.warn('clipboard API 写入失败, 退回 execCommand', err)
    }
  }

  const ta = document.createElement('textarea')
  ta.value = value
  // 不能用 display:none / visibility:hidden, 那样选不中也就复制不了
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
  ta.setAttribute('readonly', '')
  document.body.appendChild(ta)
  try {
    ta.select()
    ta.setSelectionRange(0, ta.value.length)
    if (!document.execCommand?.('copy')) {
      throw new Error('execCommand copy 失败')
    }
  }
  finally {
    ta.remove()
  }
}
