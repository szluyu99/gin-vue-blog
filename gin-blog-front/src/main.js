// vue
import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'

import { pinia } from './store'
import { useAppStore } from './store/app'
import { setupErrorReport } from './utils/error-report'
import { setupMock } from './utils/http'
import { sanitizePersistedLogin } from './utils/legacy-storage'
// custom style
import './styles/themes.css'
import './styles/index.css'

import './styles/common.css'

import './styles/animate.css'
// unocss
import 'uno.css'
import '@unocss/reset/tailwind.css'

async function bootstrap() {
  // 旧版本存在 localStorage 里的 token / 密码, 升级后清掉
  sanitizePersistedLogin('gvb_blog_user', ['loggedIn', 'lastUsername'])
  await setupMock() // mock 模式下需要在发出请求前装上适配器
  setupErrorReport('front') // 越早挂越好, 启动过程里的异常也要收得到

  const app = createApp(App)
  app.use(router)
  app.use(pinia)
  const appStore = useAppStore(pinia)
  appStore.initTheme() // index.html 已经加过 class, 这里把 store 状态对齐
  appStore.initFontSize()
  app.mount('#app')
}

bootstrap()
