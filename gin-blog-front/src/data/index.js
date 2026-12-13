import { capabilities } from './capabilities'
import { assertContentSource, CONTENT_METHODS, INTERACTION_METHODS } from './content'
import remoteInteractions from './interactions'
import remote from './sources/remote'
import { createStaticSource } from './sources/static'

export { capabilities }

/*
按构建配置选择内容源:
- remote: 走后端 (mock 模式也是它, 由 axios adapter 拦截)
- static: 读构建时导出到 <base>/data/ 的 JSON, 见 scripts/export-static-data.mjs

门面只按方法名转发, 第一次调用时才取实现: http -> store -> api -> data -> remote -> http
是一个环, 在模块加载时读 remote 的话, 谁先被 import 决定它是不是还没定义。
*/

/**
 * @param {readonly string[]} names
 * @param {() => Record<string, Function>} resolve
 */
function delegate(names, resolve) {
  return Object.fromEntries(names.map(name => [name, (...args) => resolve()[name](...args)]))
}

/**
 * 静态站没有后端: 交互接口统一拒绝, 由页面按 capabilities 隐藏入口;
 * 访客上报是后台静默动作, 直接当成功
 */
export function offlineInteractions() {
  return Object.fromEntries(INTERACTION_METHODS.map(name => [
    name,
    name === 'report'
      ? () => Promise.resolve({ code: 0, message: 'OK', data: null })
      : () => Promise.reject(Object.assign(new Error('静态站不支持这个操作'), { code: 403, data: null })),
  ]))
}

let contentSource
export const content = delegate(CONTENT_METHODS, () => contentSource ??= capabilities.source === 'static'
  ? assertContentSource('static', createStaticSource(`${import.meta.env.BASE_URL}data/`))
  : assertContentSource('remote', remote))

let interactionSource
export const interactions = delegate(INTERACTION_METHODS, () => interactionSource ??= capabilities.backend
  ? remoteInteractions
  : offlineInteractions())
