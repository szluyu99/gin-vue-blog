import { Icon } from '@iconify/vue'
import { NIcon } from 'naive-ui'
import { h } from 'vue'

/**
 * 使用 NIcon 渲染图标
 *
 * 图标默认是装饰性的 (菜单、面包屑旁边都有文字)。NIcon 默认带 role="img" 却没有
 * 可访问名称, 读屏会连念一串「图片」, 所以统一 aria-hidden;
 * 需要图标自己发声时传 `{ 'aria-hidden': false, 'aria-label': '...' }` 覆盖。
 */
export function renderIcon(icon, props = { size: 12 }) {
  return () => h(NIcon, { 'aria-hidden': true, ...props }, { default: () => h(Icon, { icon }) })
}
