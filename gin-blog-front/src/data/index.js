import { assertContentSource } from './content'
import interactions from './interactions'
import remote from './sources/remote'

export { capabilities } from './capabilities'

// 目前只有走后端的 remote (mock 模式也是它, 由 axios adapter 拦截);
// 静态站以后在这里按构建配置换成读 JSON 的实现
export const content = assertContentSource('remote', remote)
export { interactions }
