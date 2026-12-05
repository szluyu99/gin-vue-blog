import { createApp } from 'vue'
import App from './App.vue'

import { setupRouter } from './router'
import { setupStore } from './store'
import { setupErrorReport, setupMock, setupNaiveDiscreteApi, setupNaiveUnocss, setupThemeVars } from './utils'
import { dropLegacyRememberedPassword, sanitizePersistedLogin } from './utils/legacy-storage'
import '@unocss/reset/tailwind.css'
import 'uno.css'

async function bootstrap() {
  // 旧版本存在 localStorage 里的 token / 明文密码, 升级后清掉
  sanitizePersistedLogin('gvb_admin_auth', ['loggedIn'])
  dropLegacyRememberedPassword()
  await setupMock() // mock 模式下需要在发出请求前装上适配器
  setupErrorReport('admin') // 越早挂越好, 启动过程里的异常也要收得到
  const app = createApp(App)
  setupStore(app) // 优先级最高
  setupNaiveUnocss()
  setupThemeVars() // 让 uno.config.js 里那几组语义色真的有值
  setupNaiveDiscreteApi()
  await setupRouter(app)
  app.mount('#app')
}

bootstrap()
