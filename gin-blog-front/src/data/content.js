/*
内容读取契约: 页面展示用到的只读数据都从这里列出的方法取。

动态站由 sources/remote.js 走后端接口; 以后的静态站只要按同一组方法名
从构建期生成的 JSON 返回同样结构的 { code, data }, 页面和组件不用改一行。
登录、评论、点赞这类需要后端的接口不在这里, 见 interactions.js。
*/
export const CONTENT_METHODS = Object.freeze([
  'about',
  'getPageList',
  'getHomeData',
  'getArticles',
  'getRandomArticle',
  'getArticleDetail',
  'getArchives',
  'getArchiveYears',
  'getHotArticles',
  'searchArticles',
  'searchArticlesPage',
  'getCategorys',
  'getTags',
  'getSeriesList',
  'getSeriesPage',
  'getMessages',
  'getLinks',
  'getTalks',
  'getAlbum',
  'getAlbumCollections',
  'getTalk',
  'getComments',
  'getCommentReplies',
  'locateComment',
])

/*
必须有后端的交互接口: 登录注册、发表删除、点赞收藏、通知、个人资料。
和内容契约一样显式列出, 门面按名字转发, 不依赖模块的加载顺序。
*/
export const INTERACTION_METHODS = Object.freeze([
  'login',
  'register',
  'forgotPassword',
  'resetPassword',
  'logout',
  'sendCode',
  'report',
  'getMyComments',
  'deleteMyComment',
  'getUser',
  'updateUser',
  'changePassword',
  'saveMessage',
  'saveComment',
  'saveLikeComment',
  'saveLikeArticle',
  'saveFavorite',
  'removeFavorite',
  'getFavorites',
  'getLikedArticles',
  'getNotifications',
  'getUnreadNotificationCount',
  'readNotifications',
  'deleteNotifications',
])

/**
 * 校验一个内容源实现了契约里的全部方法, 缺了就在启动时报错,
 * 而不是等用户点到某个页面才发现空白
 * @param {string} name 数据源名字, 只用于报错信息
 * @param {Record<string, Function>} source
 */
export function assertContentSource(name, source) {
  const missing = CONTENT_METHODS.filter(method => typeof source?.[method] !== 'function')
  if (missing.length) {
    throw new Error(`数据源 ${name} 缺少方法: ${missing.join(', ')}`)
  }
  const extra = Object.keys(source).filter(method => !CONTENT_METHODS.includes(method))
  if (extra.length) {
    throw new Error(`数据源 ${name} 有契约外的方法: ${extra.join(', ')}`)
  }
  return source
}
