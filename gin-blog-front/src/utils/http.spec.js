import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import api from '@/api'
import { useAppStore, useUserStore } from '@/store'
import { baseRequest } from '@/utils/http'

/*
拦截器是模块内的私有函数, 这里不直接调用它们, 而是替换 axios 的 adapter:
请求不会真正发出, 但完整走一遍 请求拦截 -> adapter -> 响应拦截 的链路。
*/

// adapter 收到的 config, 用来断言请求头
let lastConfig
// adapter 返回的响应体, 每个用例按需设置
let responseBody

const originalAdapter = baseRequest.defaults.adapter

function fakeAdapter(config) {
  lastConfig = config
  return Promise.resolve({
    data: responseBody,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  })
}

describe('http 拦截器', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    lastConfig = undefined
    responseBody = { code: 0, message: 'OK', data: null }
    baseRequest.defaults.adapter = fakeAdapter
    // 源码里直接用了全局的 $message (由 App.vue 注入)
    window.$message = { error: vi.fn(), success: vi.fn() }
  })

  afterEach(() => {
    baseRequest.defaults.adapter = originalAdapter
  })

  it('业务码为 0 时把 data 层直接抛给调用方', async () => {
    responseBody = { code: 0, message: 'OK', data: { id: 1 } }

    const resp = await baseRequest.get('/config')

    // 注意: 拿到的是后端响应体本身, 不是 axios 的 response
    expect(resp).toEqual(responseBody)
    expect(window.$message.error).not.toHaveBeenCalled()
  })

  it('业务码非 0 时 reject 并弹错误提示', async () => {
    responseBody = { code: 9004, message: '数据库操作异常', data: null }

    await expect(baseRequest.get('/config')).rejects.toEqual(responseBody)
    expect(window.$message.error).toHaveBeenCalledWith('数据库操作异常')
  })

  it('业务码 1203 (token 失效) 会清掉登录态', async () => {
    const userStore = useUserStore()
    userStore.setLoggedIn()
    responseBody = { code: 1203, message: 'token 已失效', data: null }

    await expect(baseRequest.get('/user/info')).rejects.toMatchObject({ code: 1203 })
    expect(userStore.loggedIn).toBe(false)
  })

  // 前台原来漏了 1204 (TOKEN 格式错误): 旧版本 / 其它应用留下的坏 cookie
  // 会让本地一直显示已登录, 实际每个接口都失败, 又不会退回未登录
  it.each([1201, 1202, 1203, 1204, 1207, 1209, 1210])('业务码 %i 都会清掉登录态', async (code) => {
    const userStore = useUserStore()
    userStore.setLoggedIn()
    responseBody = { code, message: '登录状态已失效', data: null }

    await expect(baseRequest.get('/user/info')).rejects.toMatchObject({ code })
    expect(userStore.loggedIn).toBe(false)
    // 服务端已经清掉坏 cookie, 这里同步引导重新登录
    expect(useAppStore().loginFlag).toBe(true)
  })

  // 后台同步类请求: 只清状态, 不突然弹出登录框打断用户
  it('silent 请求遇到鉴权业务码时不弹登录框', async () => {
    const userStore = useUserStore()
    userStore.setLoggedIn()
    responseBody = { code: 1203, message: '登录状态已失效', data: null }

    await expect(baseRequest.get('/user/info', { silent: true })).rejects.toMatchObject({ code: 1203 })
    expect(userStore.loggedIn).toBe(false)
    expect(useAppStore().loginFlag).toBe(false)
  })

  // 回归: 会话过期时可能有多个请求在途, 用户已经重新登录成功,
  // 旧请求晚到的 1201 不能把新会话再踢下线、也不该再弹「token 已失效」
  it('旧会话晚到的鉴权失败不会清掉新会话', async () => {
    const userStore = useUserStore()
    userStore.setLoggedIn()

    let resolveOld
    baseRequest.defaults.adapter = config => new Promise((resolve) => {
      resolveOld = () => resolve({
        data: { code: 1203, message: 'token 已失效', data: null },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      })
    })
    const pending = baseRequest.get('/user/info')
    await vi.waitFor(() => expect(resolveOld).toBeTruthy())

    // 旧会话失效后用户立刻用新会话登录
    userStore.resetLoginState()
    userStore.setLoggedIn()
    const epoch = userStore.authEpoch

    resolveOld()
    await expect(pending).rejects.toMatchObject({ code: 1203 })
    expect(userStore.loggedIn).toBe(true)
    expect(userStore.authEpoch).toBe(epoch)
    expect(window.$message.error).not.toHaveBeenCalled()
  })

  // 后台同步类请求发现没登录时只清本地状态, 不应突然弹出登录框打断用户
  it('silent 的 needToken 请求没登录时不弹提示也不弹登录框', async () => {
    const appStore = useAppStore()

    const request = baseRequest.get('/user/info', { needToken: true, silent: true })
    await expect(request).rejects.toThrow('当前没有登录')

    expect(lastConfig).toBeUndefined()
    expect(appStore.loginFlag).toBe(false)
    expect(window.$message.error).not.toHaveBeenCalled()
  })

  it('needToken 的请求不再往请求头塞 token (凭据走 HttpOnly cookie)', async () => {
    const userStore = useUserStore()
    userStore.setLoggedIn()

    await baseRequest.get('/user/info', { needToken: true })

    expect(lastConfig.headers.Authorization).toBeUndefined()
  })

  it('不需要 token 的请求不会带 Authorization', async () => {
    await baseRequest.get('/config')
    expect(lastConfig.headers.Authorization).toBeUndefined()
  })

  it('needToken 但没登录时请求不发出, 并弹出登录框', async () => {
    const appStore = useAppStore()
    expect(appStore.loginFlag).toBe(false)

    await expect(baseRequest.get('/user/info', { needToken: true })).rejects.toThrow('当前没有登录')

    // 请求被拦在 adapter 之前
    expect(lastConfig).toBeUndefined()
    expect(appStore.loginFlag).toBe(true)
    expect(window.$message.error).toHaveBeenCalledWith('当前没有登录，请先登录！')
  })

  it('超时和断网会给出对应提示', async () => {
    baseRequest.defaults.adapter = () =>
      Promise.reject(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }))
    await expect(baseRequest.get('/config')).rejects.toThrow('timeout')
    expect(window.$message.error).toHaveBeenCalledWith('请求超时，请稍后重试')

    baseRequest.defaults.adapter = () =>
      Promise.reject(Object.assign(new Error('offline'), { code: 'ERR_NETWORK' }))
    await expect(baseRequest.get('/config')).rejects.toThrow('offline')
    expect(window.$message.error).toHaveBeenCalledWith('网络异常，请检查网络连接')
  })

  it('带状态码的请求失败会把状态码带进提示', async () => {
    baseRequest.defaults.adapter = () =>
      Promise.reject(Object.assign(new Error('boom'), { code: 'ERR_BAD_RESPONSE', response: { status: 502 } }))

    await expect(baseRequest.get('/config')).rejects.toThrow('boom')
    expect(window.$message.error).toHaveBeenCalledWith('请求失败 (502)')
  })

  // 后台同步类请求失败不该伪装成用户刚做的操作失败
  it('silent 请求业务失败时不弹提示, 但照常 reject', async () => {
    responseBody = { code: 9004, message: '数据库操作异常', data: null }

    await expect(baseRequest.get('/notification/unread', { silent: true })).rejects.toEqual(responseBody)
    expect(window.$message.error).not.toHaveBeenCalled()
  })

  it('silent 请求遇到 token 失效仍会清掉登录态', async () => {
    const userStore = useUserStore()
    userStore.setLoggedIn()
    responseBody = { code: 1203, message: 'token 已失效', data: null }

    await expect(baseRequest.get('/notification/unread', { silent: true })).rejects.toMatchObject({ code: 1203 })
    expect(userStore.loggedIn).toBe(false)
    expect(window.$message.error).not.toHaveBeenCalled()
  })

  it('silent 请求网络失败时不弹提示', async () => {
    // 真实 axios 的网络错误会带上请求 config, 这里手工补上以模拟 silent 请求
    baseRequest.defaults.adapter = config =>
      Promise.reject(Object.assign(new Error('offline'), { code: 'ERR_NETWORK', config }))

    await expect(baseRequest.get('/notification/unread', { silent: true })).rejects.toThrow('offline')
    expect(window.$message.error).not.toHaveBeenCalled()
  })

  it('$message 还没挂载时不会抛 TypeError', async () => {
    window.$message = undefined
    responseBody = { code: 9004, message: '数据库操作异常', data: null }

    await expect(baseRequest.get('/config')).rejects.toMatchObject({ code: 9004 })
  })

  // 回归: 访客上报是匿名的统计请求, 后端重启 / 限流 / 断网时不能给访客弹错误
  it('访客上报失败不弹提示', async () => {
    baseRequest.defaults.adapter = (config) => {
      lastConfig = config
      return Promise.reject(Object.assign(new Error('offline'), { code: 'ERR_NETWORK', config }))
    }

    await expect(api.report()).rejects.toThrow('offline')
    expect(lastConfig?.silent).toBe(true)
    expect(window.$message.error).not.toHaveBeenCalled()
  })
})
