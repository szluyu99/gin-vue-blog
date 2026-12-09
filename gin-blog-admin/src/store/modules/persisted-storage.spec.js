import { createPinia, setActivePinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'

// 这些 store 只在 action 里用到接口 / 路由, 创建时不发请求, 替换成空实现即可
vi.mock('@/api', () => ({ default: {} }))
vi.mock('@/router', () => ({
  router: { push: vi.fn(), replace: vi.fn(), currentRoute: { query: {} } },
  resetRouter: vi.fn(),
}))
vi.mock('@/router/routes', () => ({
  asyncRoutes: [],
  basicRoutes: [],
  vueModules: {},
}))
vi.mock('@/layout/index.vue', () => ({ default: {} }))
vi.mock('@/store', () => ({
  usePermissionStore: vi.fn(),
  useTagStore: vi.fn(),
  useUserStore: vi.fn(),
}))
vi.mock('@/composables/useUnsavedGuard', () => ({
  resetSkipUnsavedGuard: vi.fn(),
  skipUnsavedGuard: vi.fn(),
}))

const backup = {}

function breakStorage(name) {
  backup[name] = Object.getOwnPropertyDescriptor(window, name)
  Object.defineProperty(window, name, {
    configurable: true,
    get() {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    },
  })
}

afterEach(() => {
  for (const name of Object.keys(backup)) {
    Object.defineProperty(window, name, backup[name])
    delete backup[name]
  }
})

/*
回归: 浏览器禁用站点数据时, window.localStorage 的 getter 直接抛 SecurityError。
pinia-plugin-persistedstate 创建 store 时就会取 storage (取值在插件的 try/catch
之外), 模块里写 `storage: window.localStorage` 更是在 import 阶段就抛; 主题
store 又在 main.js 的 setupThemeSync 里最先创建, 于是整个启动链在 app.mount
之前就断了, 后台白屏。每个持久化 store 都必须显式传容错 storage。

store 模块必须等 storage 挂掉之后再 import, 才能复现真实启动顺序。
*/
describe('持久化 store 在站点数据被禁用时可用', () => {
  it('auth / permission / tag / theme 都能 import 并创建, 退回默认值', async () => {
    breakStorage('localStorage')
    breakStorage('sessionStorage')
    vi.resetModules()

    const { useAuthStore } = await import('./auth')
    const { usePermissionStore } = await import('./permission')
    const { useTagStore } = await import('./tag')
    const { useThemeStore } = await import('./theme')

    const pinia = createPinia()
    pinia.use(piniaPluginPersistedstate)
    // pinia 4 的插件在 install(app) 之前只是暂存, 不真正生效
    createApp({}).use(pinia)
    setActivePinia(pinia)

    expect(() => useAuthStore()).not.toThrow()
    expect(useAuthStore().loggedIn).toBe(false)

    expect(() => usePermissionStore()).not.toThrow()
    expect(usePermissionStore().accessRoutes).toEqual([])

    expect(() => useTagStore()).not.toThrow()
    expect(useTagStore().tags).toEqual([])

    expect(() => useThemeStore()).not.toThrow()
    expect(useThemeStore().mode).toBe('system')
  })
})
