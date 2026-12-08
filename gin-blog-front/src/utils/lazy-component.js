import { defineAsyncComponent } from 'vue'

import { reloadOnChunkError } from '@/utils/chunk-reload'

/*
发版后旧标签页里的按需组件会 404

路由组件加载失败会走 router.onError, 那边已经会刷新一次拿新的 index.html。
弹窗这类不经过路由的按需组件 (defineAsyncComponent) 加载失败时没有任何处理:
点击「登录」「搜索」一点反应都没有, 用户只能猜着刷新。
这里在加载失败时走同一套 chunk 错误处理, 需要时自动刷新。
*/
export function lazyComponent(load) {
  return defineAsyncComponent(() => load().catch((err) => {
    reloadOnChunkError(err)
    throw err
  }))
}
