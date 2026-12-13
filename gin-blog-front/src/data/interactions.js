import { baseRequest, request } from '@/utils/http'

/*
需要后端的交互: 登录注册、发表 / 删除、点赞收藏、通知、个人资料。
静态站没有这些能力, 页面按 capabilities.js 决定隐藏或换成替代方案,
而不是在这里返回假成功。
*/
export default {
  login: (data = {}) => baseRequest.post('/login', data),
  register: (data = {}) => baseRequest.post('/register', data),
  /** 申请重置密码邮件(不管邮箱是否存在都返回成功) */
  forgotPassword: data => baseRequest.post('/password/forgot', data),
  /** 用邮件里的一次性 code 重置密码 */
  resetPassword: data => baseRequest.post('/password/reset', data),
  // 带上凭据: 后端退出登录时会把 token 版本 +1, 让泄露出去的 token 也失效
  logout: () => baseRequest.post('/logout', undefined, { needToken: true }),
  /** 发送验证码 */
  sendCode: params => baseRequest.get('/code', { params }),
  /** 上报访客信息: 统计访问量与访客地域, 匿名接口。失败不该打扰访客, 静默 */
  report: () => baseRequest.post('/report', undefined, { silent: true }),

  /** 我的评论: 需要登录 */
  getMyComments: (params = {}) => request.get('/comment/my', { params, needToken: true }),
  /** 删除自己的评论: 顶级评论会连带删除它的回复 */
  deleteMyComment: id => request.delete(`/comment/${id}`, { needToken: true }),

  // ! 需要 Token 的接口
  /** 根据 token 获取当前用户信息 */
  getUser: (config = {}) => request.get('/user/info', { needToken: true, ...config }),
  /** 修改当前用户信息 */
  updateUser: data => request.put('/user/info', data, { needToken: true }),
  /** 修改当前用户密码(需要旧密码, 成功后该用户所有 token 失效) */
  changePassword: data => request.put('/user/password', data, { needToken: true }),
  /** 留言 */
  saveMessage: data => request.post('/message', data, { needToken: true }),
  /** 评论 */
  saveComment: data => request.post('/comment', data, { needToken: true }),
  /** 点赞评论 */
  saveLikeComment: id => request.post(`/comment/like/${id}`, undefined, { needToken: true }),
  /** 点赞文章 */
  saveLikeArticle: id => request.post(`/article/like/${id}`, undefined, { needToken: true }),
  /** 收藏文章(幂等) */
  saveFavorite: id => request.post(`/article/${id}/favorite`, undefined, { needToken: true }),
  /** 取消收藏(幂等) */
  removeFavorite: id => request.delete(`/article/${id}/favorite`, { needToken: true }),
  /** 我收藏的文章 */
  getFavorites: (params = {}) => request.get('/favorite/list', { params, needToken: true }),
  /** 我赞过的文章: 只读, 由后端按点赞集合查公开文章 */
  getLikedArticles: (params = {}) => request.get('/article/liked', { params, needToken: true }),
  /** 站内通知列表 */
  getNotifications: (params = {}, config = {}) => request.get('/notification/list', { params, needToken: true, ...config }),
  /** 未读通知数 */
  getUnreadNotificationCount: (config = {}) => request.get('/notification/unread', { needToken: true, ...config }),
  /** 标记通知已读, ids 为空表示全部已读 */
  readNotifications: (ids = []) => request.put('/notification/read', { ids }, { needToken: true }),
  /** 删除通知 */
  deleteNotifications: ids => request.delete('/notification', { data: { ids }, needToken: true }),
}
