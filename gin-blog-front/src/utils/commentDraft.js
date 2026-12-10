/*
评论草稿: 写了一半切走页面 / 刷新 / 手滑关掉标签, 回来还能接着写。

正文评论框和回复框各存一份, 同一篇文章(说说 / 友链页)互不影响。回复框
跟随现有行为: 在一条评论下换了回复对象, 已经写的内容不会被清掉, 所以
这里也只按「是不是回复框」区分, 不按父评论 id 拆开。

只存纯文本, 空白内容直接删掉不占存储; localStorage 被禁用时静默跳过,
不能因为草稿读写把评论功能拖垮。
*/
import { safeStorage } from './safe-storage'

const KEY_PREFIX = 'blog-comment-draft'

function keyOf(type, topicId, scope) {
  return `${KEY_PREFIX}-${type}-${topicId ?? 0}-${scope}`
}

/**
 * 保存草稿; 内容为空 (或只有空白) 时清掉这一份。
 * @param {{ type: number, topicId: number, scope: 'root' | 'reply' }} box
 * @param {string} content
 */
export function saveDraft(box, content) {
  const key = keyOf(box.type, box.topicId, box.scope)
  if (!content || !content.trim()) {
    safeStorage.removeItem(key)
    return
  }
  safeStorage.setItem(key, content)
}

/**
 * 读取草稿, 没有时返回空字符串。
 * @param {{ type: number, topicId: number, scope: 'root' | 'reply' }} box
 */
export function loadDraft(box) {
  return safeStorage.getItem(keyOf(box.type, box.topicId, box.scope)) ?? ''
}

/**
 * 提交成功 / 主动丢弃时清掉草稿。
 * @param {{ type: number, topicId: number, scope: 'root' | 'reply' }} box
 */
export function clearDraft(box) {
  safeStorage.removeItem(keyOf(box.type, box.topicId, box.scope))
}
