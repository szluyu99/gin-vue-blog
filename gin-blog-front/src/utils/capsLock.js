/**
 * 当前按键事件是否处于大写锁定状态
 *
 * 密码框里开着大写锁定时，输进去的是 SHIFT 后的字符，用户看不到输入内容，
 * 只会看到「密码错误」。KeyboardEvent.getModifierState 在合成事件或很老的
 * 浏览器上可能不存在，取不到就当作没开，不影响输入。
 *
 * @param {KeyboardEvent} event
 * @returns {boolean} 大写锁定是否开启; 取不到状态时按未开启处理
 */
export function isCapsLockOn(event) {
  return !!event?.getModifierState?.('CapsLock')
}
