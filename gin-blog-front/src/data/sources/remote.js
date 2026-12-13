import { request } from '@/utils/http'

// 动态站的内容源: 直接请求后端 /front 接口
export default {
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
}
