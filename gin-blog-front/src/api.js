import { baseRequest, request } from '@/utils/http'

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

  /** 关于我 */
  about: () => request.get('/about'),
  /** 获取页面 */
  getPageList: () => request.get('/page'),
  /** 首页数据 */
  getHomeData: () => request.get('/home'),
  /** 首页文章列表 */
  getArticles: params => request.get('/article/list', { params }),
  /** 随机一篇公开文章 (随便逛逛) */
  getRandomArticle: () => request.get('/article/random'),
  /** 文章详情 */
  getArticleDetail: id => request.get(`/article/${id}`),
  /** 文章归档 */
  getArchives: (params = {}) => request.get('/article/archive', { params }),
  getArchiveYears: (params = {}) => request.get('/article/archive/years', { params }),
  /** 热门文章 (按阅读量倒序) */
  getHotArticles: (params = {}) => request.get('/article/hot', { params }),
  /** 文章搜索 */
  searchArticles: (params = {}) => request.get('/article/search', { params }),
  /** 文章搜索(分页, 独立搜索页用) */
  searchArticlesPage: (params = {}) => request.get('/article/search/page', { params }),

  /** 菜单列表 */
  getCategorys: () => request.get('/category/list'),
  /** 标签列表 */
  getTags: () => request.get('/tag/list'),
  /** 专栏列表 */
  getSeriesList: () => request.get('/series/list'),
  /** 专栏详情: 按专栏序号返回同专栏文章 */
  getSeriesPage: name => request.get('/series', { params: { name } }),
  /** 留言列表 */
  getMessages: () => request.get('/message/list'),
  /** 友链列表 */
  getLinks: () => request.get('/link/list'),
  /** 说说列表 */
  getTalks: (params = {}) => request.get('/talk/list', { params }),
  /** 相册照片 (分页, 可按合集筛选) */
  getAlbum: (params = {}) => request.get('/album', { params }),
  /** 相册合集 (带照片数) */
  getAlbumCollections: () => request.get('/album/collections'),
  /** 说说详情 */
  getTalk: id => request.get(`/talk/${id}`),
  /** 评论列表 */
  getComments: (params = {}) => request.get('/comment/list', { params }),
  /** 评论回复列表 */
  getCommentReplies: (id, params = {}) => request.get(`/comment/replies/${id}`, { params }),
  /** 通知定位: 回复挂在哪个顶级评论下、在第几页 */
  locateComment: (id, params = {}) => request.get(`/comment/locate/${id}`, { params }),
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
