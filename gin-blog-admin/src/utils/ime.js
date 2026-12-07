/**
 * 中文输入法组词时按回车是在选词, 不是提交。
 * Chrome 会照常派发 keydown, 此时 `isComposing` 为 true; 个别浏览器只给 `keyCode === 229`。
 * 不拦的话管理员拼音打到一半表格就刷新一次, 前台留言也可能把半截内容发出去。
 */
export function isImeComposing(event) {
  return !!event?.isComposing || event?.keyCode === 229
}
