// vue
import { createApp } from 'vue'
import App from './App.vue'
import { capabilities } from './data/capabilities'
import { vFadeImage } from './directives/fade-image'
import { vTilt } from './directives/tilt'

import { router } from './router'
import { pinia } from './store'
import { useAppStore } from './store/app'
import { installImageFallback } from './utils'
import { setupErrorReport } from './utils/error-report'
import { setupMock } from './utils/http'
import { sanitizePersistedLogin } from './utils/legacy-storage'
import { syncSiteFeedLink } from './utils/meta'
import { installPrefetch } from './utils/prefetch'
import { installViewTransitions } from './utils/view-transition'
// 重置样式必须最先加载: 它里面有 button,[type=button]{background-color:transparent},
// 和 .the-button 这类组件类同优先级, 放在后面会把按钮底色清掉 (评论「提交」按钮白字透明底, 浅色下看不见)
import '@unocss/reset/tailwind.css'
// custom style
import './styles/themes.css'
import './styles/index.css'

import './styles/common.css'

import './styles/animate.css'
import './styles/ambient.css'
// 打印样式: 只影响 @media print, 不改变屏幕上的样子
import './styles/print.css'
// unocss
import 'uno.css'

async function bootstrap() {
  // 旧版本存在 localStorage 里的 token / 密码, 升级后清掉
  sanitizePersistedLogin('gvb_blog_user', ['loggedIn', 'lastUsername'])
  await setupMock() // mock 模式下需要在发出请求前装上适配器
  setupErrorReport('front') // 越早挂越好, 启动过程里的异常也要收得到
  installImageFallback() // 图片失效时换成占位图, 正文里的图片也能覆盖到
  syncSiteFeedLink(capabilities) // 没有 RSS 的构建不声明订阅, 静态站的订阅跟着部署目录走

  const app = createApp(App)
  app.directive('tilt', vTilt)
  app.directive('fade-image', vFadeImage)
  app.use(router)
  app.use(pinia)
  // 页面切换转场: 不支持 / 关闭特效 / 减少动效时自动跳过
  installViewTransitions(router)
  // 悬停站内链接时提前取回目标页面的代码块, 点击后少等一次网络
  installPrefetch(router)
  const appStore = useAppStore(pinia)
  appStore.initTheme() // index.html 已经加过 class, 这里把 store 状态对齐
  appStore.initFontSize()
  appStore.initReadingFont()
  appStore.initSpeechRate()
  appStore.initEffects()
  app.mount('#app')
}

bootstrap()
