import axios from 'axios'
import { useAppStore, useUserStore } from '@/store'

// 是否使用 mock 数据: 开启后不请求后端, 由 src/mock 返回假数据
const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true'

// 通用请求
export const baseRequest = axios.create(
  {
    baseURL: import.meta.env.VITE_API,
    timeout: 12000,
  },
)

baseRequest.interceptors.request.use(requestSuccess, requestFail)
baseRequest.interceptors.response.use(responseSuccess, responseFail)

// 前台请求
export const request = axios.create(
  {
    baseURL: `${import.meta.env.VITE_API}/front`,
    timeout: 12000,
  },
)

request.interceptors.request.use(requestSuccess, requestFail)
request.interceptors.response.use(responseSuccess, responseFail)

// mock 数据通过动态引入, 使其只出现在 mock 构建的产物中
// 需要在应用挂载前调用, 见 main.js
export async function setupMock() {
  if (!USE_MOCK) {
    return
  }
  const { mockAdapter } = await import('@/mock')
  baseRequest.defaults.adapter = mockAdapter
  request.defaults.adapter = mockAdapter
}

/**
 * 请求成功拦截
 * @param {import('axios').InternalAxiosRequestConfig} config
 */
function requestSuccess(config) {
  // 响应回来时用它判断请求属于哪个登录会话: 旧会话晚到的鉴权失败
  // 不能把已经重新登录的新会话再踢下线
  config.authEpoch = useUserStore().authEpoch
  if (config.needToken) {
    // 凭据由浏览器自动带上(HttpOnly cookie), 这里只做"看起来没登录就别发"的前置判断
    const { loggedIn } = useUserStore()
    if (!loggedIn) {
      // 把 config 带进错误对象: 下面按 silent 决定要不要弹提示 / 登录框,
      // 不带的话后台同步类请求（未读数、资料刷新）也会突然弹出一个登录框
      return Promise.reject(new axios.AxiosError('当前没有登录，请先登录！', 401, config))
    }
  }
  return config
}

/**
 * 请求失败拦截
 * @param {any} error
 */
function requestFail(error) {
  return Promise.reject(error)
}

/**
 * 响应成功拦截
 * @param {import('axios').AxiosResponse} response
 */
function responseSuccess(response) {
  const responseData = response.data
  const { code, message } = responseData
  if (code !== 0) { // 与后端约定业务状态码
    // 这些码都表示本地登录态已经无效: token 不存在/过期/不正确/格式错/被吊销、
    // 强制下线、账号被禁用。1204 是后台带上、前台漏掉的「token 格式错误」：
    // 升级前留下的旧 cookie 会让本地一直显示已登录，实际每个接口都失败
    if ([1201, 1202, 1203, 1204, 1207, 1209, 1210].includes(code)) {
      const userStore = useUserStore()
      // 只处理当前会话的响应: 会话过期后可能有多个请求在途, 用户已经重新登录,
      // 旧请求晚到的 1201 不能把新会话清掉, 也不该再弹「token 已失效」
      if (response.config?.authEpoch !== userStore.authEpoch) {
        return Promise.reject(responseData)
      }
      // 移除 token
      userStore.resetLoginState()
      // 和服务端已清掉的 HttpOnly cookie 对齐: 主动操作失败时直接引导重新登录,
      // 否则只剩一条「登录已过期」的提示, 用户还要自己找登录入口
      if (!response.config?.silent) {
        useAppStore().setLoginFlag(true)
      }
    }
    // silent: 后台同步类请求 (未读数、资料刷新) 失败不应伪装成用户刚做的操作失败,
    // 页面自己有错误状态或下次刷新会重试
    if (!response.config?.silent) {
      // $message 在 App.vue 的 onMounted 里才挂上, 早期失败的请求可能取不到
      window.$message?.error(message)
    }
    return Promise.reject(responseData)
  }
  return Promise.resolve(responseData)
}

/**
 * 响应失败拦截
 * @param {any} error
 */
function responseFail(error) {
  const { code, message } = error
  const silent = !!error.config?.silent
  // 401 只可能来自 requestSuccess 里自己构造的 AxiosError(没有 token)
  if (code === 401) {
    const userStore = useUserStore()
    // 和业务鉴权码一样: 旧会话的 401 不能清掉刚登录的新会话、也不弹登录框
    if (error.config?.authEpoch !== userStore.authEpoch) {
      return Promise.reject(error)
    }
    // 移除 token
    userStore.resetLoginState()
    // silent 是后台同步类请求: 没登录就不再额外弹框, 等用户下一次主动操作时再提示
    if (!silent) {
      window.$message?.error(message)
      // 登录弹框
      const appStore = useAppStore()
      appStore.setLoginFlag(true)
    }
  }
  else if (!silent) {
    // 超时(ECONNABORTED)、断网(ERR_NETWORK)、5xx 等以前只进 console, 用户看不到任何反馈
    window.$message?.error(networkErrorText(error))
  }
  return Promise.reject(error)
}

/**
 * 把 axios 的错误翻译成给用户看的文案
 * @param {any} error
 */
function networkErrorText(error) {
  if (error?.code === 'ECONNABORTED') {
    return '请求超时，请稍后重试'
  }
  if (error?.code === 'ERR_NETWORK') {
    return '网络异常，请检查网络连接'
  }
  const status = error?.response?.status
  return status ? `请求失败 (${status})` : '请求失败，请稍后重试'
}
