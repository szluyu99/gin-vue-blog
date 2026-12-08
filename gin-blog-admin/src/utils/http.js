import axios from 'axios'
import { useAuthStore } from '@/store'
import { sessionEpoch } from '@/utils/session'

// 是否使用 mock 数据: 开启后不请求后端, 由 src/mock 返回假数据
const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true'

export const request = axios.create(
  {
    baseURL: import.meta.env.VITE_BASE_API,
    timeout: 12000,
  },
)

// mock 数据通过动态引入, 使其只出现在 mock 构建的产物中
// 需要在应用挂载前调用, 见 main.js
export async function setupMock() {
  if (!USE_MOCK) {
    return
  }
  const { mockAdapter } = await import('@/mock')
  request.defaults.adapter = mockAdapter
}

request.interceptors.request.use(
  // 请求成功拦截: 凭据是后端下发的 HttpOnly cookie, 浏览器会自动带上,
  // 前端不再接触 token, 这里也就没有需要塞的请求头。
  // 但要给每个请求记下发出去时的登录代际, 响应回来时才知道它属于哪个会话
  (config) => {
    config.sessionEpoch = sessionEpoch.value
    return config
  },
  // 请求失败拦截
  (error) => {
    return Promise.reject(error)
  },
)

request.interceptors.response.use(
  // 响应成功拦截
  (response) => {
    // 业务信息
    const responseData = response.data
    const { code, message, data } = responseData
    if (code !== 0) { // ! 与后端约定业务状态码
      if (data && message !== data) {
        window.$message.error(`${message} ${data}`)
      }
      else {
        window.$message.error(message)
      }
      console.error(responseData) // 控制台输出错误信息

      const authStore = useAuthStore()
      // 这几类错误都说明手上的 token 已经没用了。
      // 1201 原来只跳登录页、不清 token: 路由守卫看到 token 还在, 会把 /login 又弹回首页,
      // 用户卡在一个进不去也退不出的状态。
      // 只处理属于当前会话的响应: 退出 / 换账号后, 旧请求晚到的 1201 不能把
      // 刚重新登录的新会话再次踢下线
      if ([1201, 1202, 1203, 1204, 1207, 1209, 1210].includes(code)
        && response.config?.sessionEpoch === sessionEpoch.value) {
        authStore.forceOffline()
      }
      // 这里必须 reject: 以前两个鉴权分支直接 return, 等于 resolve(undefined),
      // 调用方的 const { data } = await ... / resp.data.token 会二次抛错
      return Promise.reject(responseData)
    }
    return Promise.resolve(responseData)
  },
  // 响应失败拦截
  (error) => {
    // 主要使用业务状态码决定状态, 一般不根据 HTTP 状态码进行操作。
    // 但断网 / 超时 / nginx 直接返回的 502/504/413 没有业务响应体,
    // 以前这些情况界面完全没提示, 用户以为点击没生效。
    const { message, data } = error.response?.data ?? {}
    if (message) {
      window.$message.error(data && data !== message ? `${message} ${data}` : message)
    }
    else {
      window.$message.error(networkErrorText(error))
    }
    return Promise.reject(error)
  },
)

// 把 axios / nginx 的错误翻译成给用户看的文案
function networkErrorText(error) {
  if (error?.code === 'ECONNABORTED') {
    return '请求超时，请稍后重试'
  }
  if (error?.code === 'ERR_NETWORK' || error?.message === 'Network Error') {
    return '网络异常，请检查网络连接'
  }
  const status = error?.response?.status
  if (status === 413) {
    return '上传的文件过大'
  }
  if (status === 500) {
    return '服务端异常'
  }
  if (status === 502 || status === 504) {
    return '服务暂时不可用，请稍后重试'
  }
  return status ? `请求失败 (${status})` : '请求失败，请稍后重试'
}
