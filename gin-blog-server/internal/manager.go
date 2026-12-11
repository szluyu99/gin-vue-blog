package ginblog

import (
	"context"
	"gin-blog/docs"
	"gin-blog/internal/handle"
	"gin-blog/internal/middleware"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	swaggerFiles "github.com/swaggo/files"
	ginSwagger "github.com/swaggo/gin-swagger"
)

var (
	// 后台管理系统接口

	categoryAPI     handle.Category     // 分类
	tagAPI          handle.Tag          // 标签
	articleAPI      handle.Article      // 文章
	userAPI         handle.User         // 用户
	userAuthAPI     handle.UserAuth     // 用户账号
	commentAPI      handle.Comment      // 评论
	talkAPI         handle.Talk         // 说说
	uploadAPI       handle.Upload       // 文件上传
	albumAPI        handle.Album        // 相册
	messageAPI      handle.Message      // 留言
	linkAPI         handle.Link         // 友情链接
	roleAPI         handle.Role         // 角色
	resourceAPI     handle.Resource     // 资源
	menuAPI         handle.Menu         // 菜单
	blogInfoAPI     handle.BlogInfo     // 博客设置
	operationLogAPI handle.OperationLog // 操作日志
	loginLogAPI     handle.LoginLog     // 登录日志
	errorLogAPI     handle.ErrorLog     // 前端错误日志(上报匿名, 管理需登录)
	pageAPI         handle.Page         // 页面
	metricsAPI      handle.Metrics      // Prometheus 指标(可选, 见配置 metrics-token)

	// 博客前台接口

	frontAPI        handle.Front        // 博客前台接口汇总
	notificationAPI handle.Notification // 站内通知(前台, 需登录)

	// 站点级输出(不在 /api 下): 站点地图 / RSS / robots.txt
	seoAPI handle.SEO
)

// TODO: 前端修改 PUT 和 PATCH 请求
func RegisterHandlers(r *gin.Engine) {
	// HTTP 请求指标: 必须在注册任何路由之前挂, Gin 在注册路由时就把当前中间件链拷进路由。
	// 配置了 server.metrics-token 才返回中间件, 未配置时日常请求没有开销
	if mw := handle.MetricsMiddleware(); mw != nil {
		r.Use(mw)
	}

	// Swagger
	docs.SwaggerInfo.BasePath = "/api"
	r.GET("/swagger/*any", ginSwagger.WrapHandler(swaggerFiles.Handler))

	// 这三个路径由 nginx 直接转发给后端, 不经过前端静态文件
	r.GET("/sitemap.xml", seoAPI.Sitemap)
	r.GET("/rss.xml", seoAPI.RSS)
	r.GET("/robots.txt", seoAPI.Robots)
	// 文章 HTML 快照: nginx 按 UA 只把搜索引擎爬虫转发到这里, 普通用户仍拿 SPA。
	// 快照接口是公开的, 加一层限流防止被当成免登录的全文出口反复刷
	prerenderLimit := middleware.RateLimit("prerender", 120, time.Minute)
	r.GET("/prerender/article/:id", prerenderLimit, seoAPI.ArticlePrerender)
	// 说说快照: sitemap 已收录说说地址, 只给爬虫输出正文, 私密说说照常 404
	r.GET("/prerender/talk/:id", prerenderLimit, seoAPI.TalkPrerender)
	// 说说列表快照: /talks 的爬虫入口, 列出最近的公开说说
	r.GET("/prerender/talks", prerenderLimit, seoAPI.TalksPrerender)
	// 分类 / 标签快照: 列出该分类或标签下的公开文章入口
	r.GET("/prerender/category/:id", prerenderLimit, seoAPI.CategoryPrerender)
	r.GET("/prerender/tag/:id", prerenderLimit, seoAPI.TagPrerender)
	// 分类 / 标签索引页快照: /categories 和 /tags 的爬虫入口
	r.GET("/prerender/categories", prerenderLimit, seoAPI.CategoriesPrerender)
	r.GET("/prerender/tags", prerenderLimit, seoAPI.TagsPrerender)
	// 专栏快照: 不带 name 是专栏索引, 带 name 是该专栏的文章列表
	r.GET("/prerender/series", prerenderLimit, seoAPI.SeriesPrerender)
	// 归档快照: 按月份列出公开文章入口
	r.GET("/prerender/archives", prerenderLimit, seoAPI.ArchivesPrerender)
	// 首页快照: 列出最新文章和站内各索引页入口
	r.GET("/prerender/home", prerenderLimit, seoAPI.HomePrerender)
	// 友链 / 关于快照: 这两个固定页也在 sitemap 里
	r.GET("/prerender/links", prerenderLimit, seoAPI.LinksPrerender)
	r.GET("/prerender/about", prerenderLimit, seoAPI.AboutPrerender)
	// 留言页快照: 列出最近审核通过的留言
	r.GET("/prerender/message", prerenderLimit, seoAPI.MessagePrerender)

	registerBaseHandler(r)
	registerAdminHandler(r)
	registerBlogHandler(r)
}

// 通用接口: 全部不需要 登录 + 鉴权
func registerBaseHandler(r *gin.Engine) {
	base := r.Group("/api")

	// TODO: 登录, 注册 记录日志
	// 频率限制: 登录 20 次/分钟, 注册 5 次/10 分钟(按 IP)
	base.POST("/login", middleware.RateLimit("login", 20, time.Minute), userAuthAPI.Login)            // 登录
	base.POST("/register", middleware.RateLimit("register", 5, 10*time.Minute), userAuthAPI.Register) // 注册
	// 找回密码: 发信按 IP 限 3 次/10 分钟, 提交新密码 10 次/分钟
	base.POST("/password/forgot", middleware.RateLimit("forgot", 3, 10*time.Minute), userAuthAPI.ForgotPassword) // 申请重置密码邮件
	base.POST("/password/reset", middleware.RateLimit("reset", 10, time.Minute), userAuthAPI.ResetPassword)      // 用邮件里的 code 重置密码
	// 退出会改状态(撤销 token / 清 cookie), 用 POST, 避免被跨站链接顺带登出
	base.POST("/logout", middleware.JWTAuth(false), userAuthAPI.Logout) // 退出登录
	// 本地图片缩略图: 匿名可访问, 文章卡片按宽度取小图, 生成结果落上传目录缓存
	base.GET("/thumb", uploadAPI.Thumbnail) // 只有现生成缩略图才计入限流, 见 Thumbnail
	// 前台每个标签页会话只报一次; 按天计数不去重, 不限流的话一个循环就能把趋势图刷上天
	base.POST("/report", middleware.RateLimit("report", 60, time.Minute), blogInfoAPI.Report) // 上报信息
	base.GET("/config", blogInfoAPI.GetConfigMap)                                             // 获取配置
	base.GET("/email/verify", userAuthAPI.VerifyCode)
	base.GET("/healthz", healthz) // 健康检查: 容器 HEALTHCHECK / 编排系统用, 只 ping 数据库
	// Prometheus 指标: 配置了 server.metrics-token 才开放, 否则 404
	base.GET("/metrics", metricsAPI.Serve)
}

// /api/healthz: 数据库可连返回 200, 否则 503。
// 不检查 Redis: 前台大部分读接口不依赖 Redis, Redis 挂了也不该把容器判死重启。
// @Summary 健康检查
// @Description 数据库可连返回 200, 否则 503; 容器 HEALTHCHECK 与编排系统使用, 不检查 Redis
// @Tags Health
// @Produce json
// @Success 200 {object} map[string]string
// @Failure 503 {object} map[string]string
// @Router /healthz [get]
func healthz(c *gin.Context) {
	sqlDB, err := handle.GetDB(c).DB()
	if err == nil {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
		defer cancel()
		err = sqlDB.PingContext(ctx)
	}
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"status": "db unavailable"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// 后台管理系统的接口: 全部需要 登录 + 鉴权
func registerAdminHandler(r *gin.Engine) {
	auth := r.Group("/api")

	// !注意使用中间件的顺序
	auth.Use(middleware.JWTAuth(true)) // 后台接口: 未登记的接口也要求登录
	auth.Use(middleware.PermissionCheck())
	auth.Use(middleware.OperationLog())
	auth.Use(middleware.ListenOnline())

	auth.GET("/home", blogInfoAPI.GetHomeInfo)      // 后台首页信息
	auth.POST("/upload", uploadAPI.UploadFile)      // 文件上传
	auth.GET("/upload/list", uploadAPI.GetList)     // 媒体库列表
	auth.GET("/upload/usage", uploadAPI.GetUsage)   // 媒体库用量
	auth.DELETE("/upload", uploadAPI.Delete)        // 删除媒体文件
	auth.PATCH("/config", blogInfoAPI.UpdateConfig) // 更新配置

	// 相册: 从媒体库挑图加入前台相册
	album := auth.Group("/album")
	{
		album.GET("/list", albumAPI.GetList)                         // 相册列表(后台)
		album.PUT("", albumAPI.Add)                                  // 加入相册
		album.PATCH("", albumAPI.UpdateCaption)                      // 修改照片说明
		album.PUT("/move", albumAPI.Move)                            // 调整顺序
		album.DELETE("", albumAPI.Remove)                            // 移出相册
		album.GET("/collections", albumAPI.GetCollections)           // 合集列表(后台)
		album.POST("/collection", albumAPI.CreateCollection)         // 新建合集
		album.PATCH("/collection", albumAPI.RenameCollection)        // 合集改名
		album.DELETE("/collection", albumAPI.RemoveCollection)       // 删除合集
		album.PUT("/collection", albumAPI.SetPhotoCollection)        // 单张放进合集
		album.PUT("/collection/batch", albumAPI.SetPhotosCollection) // 批量放进合集
	}

	// 博客设置
	setting := auth.Group("/setting")
	{
		setting.GET("/about", blogInfoAPI.GetAbout)    // 获取关于我
		setting.PUT("/about", blogInfoAPI.UpdateAbout) // 编辑关于我
	}
	// 用户模块
	user := auth.Group("/user")
	{
		user.GET("/list", userAPI.GetList)                           // 用户列表
		user.PUT("", userAPI.Update)                                 // 更新用户信息
		user.PUT("/disable", userAPI.UpdateDisable)                  // 修改用户禁用状态
		user.PUT("/password", userAPI.UpdatePassword)                // 管理员重置用户密码
		user.PUT("/current/password", userAPI.UpdateCurrentPassword) // 修改管理员密码
		user.GET("/info", userAPI.GetInfo)                           // 获取当前用户信息
		user.PUT("/current", userAPI.UpdateCurrent)                  // 修改当前用户信息
		user.GET("/online", userAPI.GetOnlineList)                   // 获取在线用户
		user.POST("/offline/:id", userAPI.ForceOffline)              // 强制用户下线
	}
	// 分类模块
	category := auth.Group("/category")
	{
		category.GET("/list", categoryAPI.GetList)     // 分类列表
		category.POST("", categoryAPI.SaveOrUpdate)    // 新增/编辑分类
		category.DELETE("", categoryAPI.Delete)        // 删除分类
		category.GET("/option", categoryAPI.GetOption) // 分类选项列表
	}
	// 标签模块
	tag := auth.Group("/tag")
	{
		tag.GET("/list", tagAPI.GetList)     // 标签列表
		tag.POST("", tagAPI.SaveOrUpdate)    // 新增/编辑标签
		tag.DELETE("", tagAPI.Delete)        // 删除标签
		tag.GET("/option", tagAPI.GetOption) // 标签选项列表
	}
	// 文章模块
	articles := auth.Group("/article")
	{
		articles.GET("/list", articleAPI.GetList)                       // 文章列表
		articles.GET("/series/list", articleAPI.GetSeriesList)          // 文章专栏列表(筛选下拉)
		articles.POST("", articleAPI.SaveOrUpdate)                      // 新增/编辑文章
		articles.PUT("/top", articleAPI.UpdateTop)                      // 更新文章置顶
		articles.GET("/:id", articleAPI.GetDetail)                      // 文章详情
		articles.PUT("/soft-delete", articleAPI.UpdateSoftDelete)       // 软删除文章
		articles.PUT("/batch/status", articleAPI.BatchUpdateStatus)     // 批量修改文章状态
		articles.PUT("/batch/category", articleAPI.BatchUpdateCategory) // 批量修改文章分类
		articles.PUT("/batch/series", articleAPI.BatchUpdateSeries)     // 批量修改文章专栏
		articles.PUT("/batch/tags", articleAPI.BatchUpdateTags)         // 批量加 / 删文章标签
		articles.PUT("/publish-now", articleAPI.PublishNow)             // 立即发布定时文章
		articles.DELETE("", articleAPI.Delete)                          // 物理删除文章
		articles.POST("/export", articleAPI.Export)                     // 导出文章
		articles.POST("/import", articleAPI.Import)                     // 导入文章
		articles.GET("/revision/list", articleAPI.GetRevisions)         // 文章修订列表
		articles.GET("/revision/:id", articleAPI.GetRevision)           // 文章修订详情
		articles.POST("/revision/restore", articleAPI.RestoreRevision)  // 恢复到指定修订
	}
	// 评论模块
	comment := auth.Group("/comment")
	{
		comment.GET("/list", commentAPI.GetList)        // 评论列表
		comment.DELETE("", commentAPI.Delete)           // 删除评论
		comment.PUT("/review", commentAPI.UpdateReview) // 修改评论审核
	}
	// 说说模块
	talk := auth.Group("/talk")
	{
		talk.GET("/list", talkAPI.GetList)  // 说说列表
		talk.GET("/:id", talkAPI.GetDetail) // 说说详情
		talk.POST("", talkAPI.SaveOrUpdate) // 新增/编辑说说
		talk.DELETE("", talkAPI.Delete)     // 删除说说
	}
	// 留言模块
	message := auth.Group("/message")
	{
		message.GET("/list", messageAPI.GetList)        // 留言列表
		message.DELETE("", messageAPI.Delete)           // 删除留言
		message.PUT("/review", messageAPI.UpdateReview) // 审核留言
	}
	// 友情链接
	link := auth.Group("/link")
	{
		link.GET("/list", linkAPI.GetList)  // 友链列表
		link.POST("", linkAPI.SaveOrUpdate) // 新增/编辑友链
		link.DELETE("", linkAPI.Delete)     // 删除友链
	}
	// 资源模块
	resource := auth.Group("/resource")
	{
		resource.GET("/list", resourceAPI.GetTreeList)          // 资源列表(树形)
		resource.POST("", resourceAPI.SaveOrUpdate)             // 新增/编辑资源
		resource.DELETE("/:id", resourceAPI.Delete)             // 删除资源
		resource.PUT("/anonymous", resourceAPI.UpdateAnonymous) // 修改资源匿名访问
		resource.GET("/option", resourceAPI.GetOption)          // 资源选项列表(树形)
	}
	// 菜单模块
	menu := auth.Group("/menu")
	{
		menu.GET("/list", menuAPI.GetTreeList)      // 菜单列表
		menu.POST("", menuAPI.SaveOrUpdate)         // 新增/编辑菜单
		menu.DELETE("/:id", menuAPI.Delete)         // 删除菜单
		menu.GET("/user/list", menuAPI.GetUserMenu) // 获取当前用户的菜单
		menu.GET("/option", menuAPI.GetOption)      // 菜单选项列表(树形)
	}
	// 角色模块
	role := auth.Group("/role")
	{
		role.GET("/list", roleAPI.GetTreeList) // 角色列表(树形)
		role.POST("", roleAPI.SaveOrUpdate)    // 新增/编辑菜单
		role.DELETE("", roleAPI.Delete)        // 删除角色
		role.GET("/option", roleAPI.GetOption) // 角色选项列表(树形)
	}
	// 操作日志模块
	loginLog := auth.Group("/login/log")
	{
		loginLog.GET("/list", loginLogAPI.GetList) // 登录日志列表
		loginLog.DELETE("", loginLogAPI.Delete)    // 删除登录日志
	}

	operationLog := auth.Group("/operation/log")
	{
		operationLog.GET("/list", operationLogAPI.GetList) // 操作日志列表
		operationLog.DELETE("", operationLogAPI.Delete)    // 删除操作日志
	}

	// 前端错误日志: 上报接口在前台(匿名), 这里只有查看和删除
	errorLog := auth.Group("/error/log")
	{
		errorLog.GET("/list", errorLogAPI.GetList) // 前端错误日志列表
		errorLog.DELETE("", errorLogAPI.Delete)    // 删除前端错误日志
	}
	// 页面模块
	page := auth.Group("/page")
	{
		page.GET("/list", pageAPI.GetList)  // 页面列表
		page.POST("", pageAPI.SaveOrUpdate) // 新增/编辑页面
		page.DELETE("", pageAPI.Delete)     // 删除页面
	}
}

// 博客前台的接口: 大部分不需要登录, 部分需要登录
func registerBlogHandler(r *gin.Engine) {
	base := r.Group("/api/front")

	// 前台接口: 允许匿名访问, 仅识别用户
	// 必须在注册任何路由之前 Use, gin 的中间件只对之后注册的路由生效。
	// 放在后面会让只读接口完全不过鉴权: 坏 token 被当成匿名放行,
	// handler 里也拿不到当前用户。
	base.Use(middleware.JWTAuth(false))

	/*
		前台全组再套一层粗粒度 IP 限流。

		读接口 (首页统计、文章详情、评论列表...) 以前完全不限流, 一个 IP 循环
		请求就能把数据库连接和 CPU 打满; 单个详情请求就要跑好几条查询。
		1200 次/分钟 (20 次/秒) 对单个 IP 的正常浏览 (包括 NAT 后的多人) 足够,
		又能挡住脚本循环。具体写接口自己的限额 (评论 10 次/分钟等) 仍然更严。
	*/
	base.Use(middleware.RateLimit("front", 1200, time.Minute))

	base.GET("/about", blogInfoAPI.GetAbout)                  // 获取关于我
	base.GET("/home", frontAPI.GetHomeInfo)                   // 前台首页
	base.GET("/page", pageAPI.GetList)                        // 前台页面
	base.GET("/album", albumAPI.FrontList)                    // 前台相册
	base.GET("/album/collections", albumAPI.FrontCollections) // 前台相册合集

	article := base.Group("/article")
	{
		article.GET("/list", frontAPI.GetArticleList)           // 前台文章列表
		article.GET("/random", frontAPI.GetRandomArticle)       // 随机文章 (随便逛逛)
		article.GET("/archive", frontAPI.GetArchiveList)        // 前台文章归档
		article.GET("/archive/years", frontAPI.GetArchiveYears) // 归档年份入口
		article.GET("/hot", frontAPI.GetHotArticleList)         // 前台热门文章 (按阅读量)
		article.GET("/:id", frontAPI.GetArticleInfo)            // 前台文章详情
		// 搜索要对标题和全文做 LIKE 扫描, 是匿名接口里最重的, 单独限流;
		// 弹窗输入有 300ms 防抖, 正常打字一分钟到不了 60 次
		searchLimit := middleware.RateLimit("search", 60, time.Minute)
		article.GET("/search", searchLimit, frontAPI.SearchArticle)          // 前台文章搜索
		article.GET("/search/page", searchLimit, frontAPI.SearchArticlePage) // 前台文章搜索(分页)
	}
	category := base.Group("/category")
	{
		category.GET("/list", frontAPI.GetCategoryList) // 前台分类列表
	}
	tag := base.Group("/tag")
	{
		tag.GET("/list", frontAPI.GetTagList) // 前台标签列表
	}
	series := base.Group("/series")
	{
		series.GET("/list", frontAPI.GetSeriesList) // 前台专栏列表
		series.GET("", frontAPI.GetSeriesPage)      // 前台专栏详情 (name 查询参数)
	}
	link := base.Group("/link")
	{
		link.GET("/list", frontAPI.GetLinkList) // 前台友链列表
	}
	message := base.Group("/message")
	{
		message.GET("/list", frontAPI.GetMessageList) // 前台留言列表
	}
	comment := base.Group("/comment")
	{
		comment.GET("/list", frontAPI.GetCommentList)                         // 前台评论列表
		comment.GET("/replies/:comment_id", frontAPI.GetReplyListByCommentId) // 根据评论 id 查询回复
		comment.GET("/locate/:comment_id", frontAPI.LocateComment)            // 通知定位: 回复挂在哪个顶级评论、第几页
		comment.GET("/my", frontAPI.GetMyCommentList)                         // 我的评论
	}
	talk := base.Group("/talk")
	{
		talk.GET("/list", frontAPI.GetTalkList) // 前台说说列表
		talk.GET("/:id", frontAPI.GetTalk)      // 前台说说详情
	}

	// 前端错误上报: 访客没有登录态, 必须匿名可访问; 防滥用靠 handler 里的按 IP 配额
	base.POST("/error/report", errorLogAPI.Report)

	// 需要登录才能进行的操作(由 handler 内的 MustCurrentUserAuth 兜底)
	// 写接口都按 IP 限流: 评论/留言 10 次每分钟, 上传 30 次每分钟, 点赞 60 次每分钟
	{
		base.POST("/upload", middleware.RateLimit("upload", 30, time.Minute), uploadAPI.UploadFile) // 文件上传
		base.GET("/user/info", userAPI.GetInfo)                                                     // 根据 Token 获取用户信息
		base.PUT("/user/info", userAPI.UpdateCurrent)                                               // 根据 Token 更新当前用户信息
		// 前台用户改密码: 校验旧密码, 成功后撤销该用户所有 token
		base.PUT("/user/password", middleware.RateLimit("password", 5, time.Minute), userAPI.UpdateCurrentPassword) // 修改当前用户密码

		base.POST("/message", middleware.RateLimit("message", 10, time.Minute), frontAPI.SaveMessage) // 前台新增留言
		base.POST("/comment", middleware.RateLimit("comment", 10, time.Minute), frontAPI.SaveComment) // 前台新增评论
		// 删除自己的评论: 顶级评论会连带回复, 计数器与后台删除同一套清理
		base.DELETE("/comment/:id", middleware.RateLimit("comment", 10, time.Minute), frontAPI.DeleteMyComment)
		// 点赞会改状态, 用 POST; GET 在浏览器里能被跨站图片/链接触发
		base.POST("/comment/like/:comment_id", middleware.RateLimit("like", 60, time.Minute), frontAPI.LikeComment) // 前台点赞评论
		base.POST("/article/like/:article_id", middleware.RateLimit("like", 60, time.Minute), frontAPI.LikeArticle) // 前台点赞文章
		// 我赞过的文章: 只读, 从点赞集合按公开文章过滤
		base.GET("/article/liked", frontAPI.GetLikedArticleList)

		// 文章收藏 (稍后读): 增删都幂等, 每人每分钟 60 次够用
		base.POST("/article/:id/favorite", middleware.RateLimit("favorite", 60, time.Minute), frontAPI.FavoriteArticle)     // 收藏文章
		base.DELETE("/article/:id/favorite", middleware.RateLimit("favorite", 60, time.Minute), frontAPI.UnfavoriteArticle) // 取消收藏
		base.GET("/favorite/list", frontAPI.GetFavoriteList)                                                                // 我收藏的文章

		// 站内通知: 只能看/改自己的, handler 里从 token 取 user_id, 不接受前端传
		notification := base.Group("/notification")
		{
			notification.GET("/list", notificationAPI.GetList)          // 通知列表
			notification.GET("/unread", notificationAPI.GetUnreadCount) // 未读数
			notification.PUT("/read", notificationAPI.Read)             // 标记已读(ids 为空则全部)
			notification.DELETE("", notificationAPI.Delete)             // 删除通知
		}
	}
}
