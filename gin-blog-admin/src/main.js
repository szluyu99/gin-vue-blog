import { createApp } from 'vue'
import App from './App.vue'

import { setupRouter } from './router'
import { setupStore } from './store'
import { installImageFallback, setupErrorReport, setupMock, setupNaiveDiscreteApi, setupNaiveUnocss, setupThemeSync } from './utils'
import { dropLegacyRememberedPassword, sanitizePersistedLogin } from './utils/legacy-storage'
import '@unocss/reset/tailwind.css'
// 放在 uno.css 前面: 组件类 (.header-btn 的 display) 要能被 lt-sm:hidden 这类工具类覆盖
import './styles/theme.css'
import 'uno.css'

async function bootstrap() {
  // 旧版本存在 localStorage 里的 token / 明文密码, 升级后清掉
  sanitizePersistedLogin('gvb_admin_auth', ['loggedIn'])
  dropLegacyRememberedPassword()
  await setupMock() // mock 模式下需要在发出请求前装上适配器
  setupErrorReport('admin') // 越早挂越好, 启动过程里的异常也要收得到
  installImageFallback() // 图片失效时换成占位图
  const app = createApp(App)
  setupStore(app) // 优先级最高
  setupNaiveUnocss()
  setupThemeSync() // 主色预设 / 明暗写到 <html> 上, uno.config.js 的语义色跟着变
  setupNaiveDiscreteApi()
  await setupRouter(app)
  app.mount('#app')
}

bootstrap()
