package handle

import (
	"errors"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"html/template"
	"log/slog"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

type Front struct{}

// 同一访客对同一篇文章的浏览量计数间隔
const articleViewInterval = time.Hour

// 搜索最多返回多少条
const searchResultLimit = 20

/*
把命中的关键字包上高亮标签

前台是用 v-html 渲染搜索结果的, 而 keyword 直接来自 query string,
所以输出必须经过 HTML 转义再插标签, 否则搜一段 <img onerror=...> 就会在浏览器里执行。

先在原文上匹配、再按片段转义。早先是先整体转义再匹配, 搜 "amp" / "lt" / "gt"
这类词时会命中转义出来的 &amp; / &lt; / &gt; 实体内部, 把实体拆开,
结果里显示成 "&amp;" 原文而不是 "&"。
*/
func highlightKeyword(text, keyword string) string {
	src := []rune(text)
	folded := foldRunes(src)
	patterns := make([][]rune, 0)
	for _, term := range utils.SplitSearchTerms(keyword) {
		if termRunes := foldRunes([]rune(term)); len(termRunes) > 0 {
			patterns = append(patterns, termRunes)
		}
	}
	if len(patterns) == 0 {
		return template.HTMLEscapeString(text)
	}
	// 长的词优先: 同时命中 "golang" 和 "go" 时整个词一起高亮, 而不是被短词先切开
	sort.SliceStable(patterns, func(i, j int) bool { return len(patterns[i]) > len(patterns[j]) })
	// 用语义标签 <mark>, 颜色交给前台主题 (原来写死 #f47466, 白底上只有 2.8:1, 深色模式也不跟着变)
	// 不区分大小写: 数据库 LIKE 搜 "go" 会命中 "Go", 高亮也要跟上, 并保留原文大小写
	var b strings.Builder
	last := 0
	for i := 0; i < len(src); {
		matched := 0
		for _, pattern := range patterns {
			if i+len(pattern) <= len(src) && runesEqual(folded[i:i+len(pattern)], pattern) {
				matched = len(pattern)
				break
			}
		}
		if matched == 0 {
			i++
			continue
		}
		b.WriteString(template.HTMLEscapeString(string(src[last:i])))
		b.WriteString("<mark>")
		b.WriteString(template.HTMLEscapeString(string(src[i : i+matched])))
		b.WriteString("</mark>")
		i += matched
		last = i
	}
	b.WriteString(template.HTMLEscapeString(string(src[last:])))
	return b.String()
}

// 逐个字符转小写; 按 rune 处理, 转换前后下标一一对应
func foldRunes(rs []rune) []rune {
	out := make([]rune, len(rs))
	for i, r := range rs {
		out[i] = unicode.ToLower(r)
	}
	return out
}

func runesEqual(a, b []rune) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// 在 rune 切片里不区分大小写地找子串, 返回 rune 下标, 找不到返回 -1
func foldIndex(src, kw []rune) int {
	if len(kw) == 0 {
		return -1
	}
	folded, fkw := foldRunes(src), foldRunes(kw)
	for i := 0; i+len(fkw) <= len(folded); i++ {
		if runesEqual(folded[i:i+len(fkw)], fkw) {
			return i
		}
	}
	return -1
}

const (
	snippetBefore   = 25  // 关键字前保留的字数
	snippetAfter    = 175 // 关键字后保留的字数
	snippetFallback = 200 // 正文里没有关键字 (只命中标题) 时取开头这么多字
)

/*
截取关键字附近的正文做搜索摘要。
原来用 strings.Index 区分大小写, 而数据库 LIKE 不区分: 搜 "go" 命中正文里的 "Go" 时找不到位置,
只命中标题时也一样, 结果把整篇正文原样塞进响应, 一次搜索最多 20 篇全文。
*/
func searchSnippet(content, keyword string) string {
	rs := []rune(content)
	// 多个词时取正文里最早出现的那个词做窗口: 多数情况下会把别的词也带进窗口,
	// 用户一眼能看到几个词是怎么共同命中的
	start, matchLen := -1, 0
	for _, term := range utils.SplitSearchTerms(keyword) {
		termRunes := []rune(term)
		if i := foldIndex(rs, termRunes); i >= 0 && (start < 0 || i < start) {
			start, matchLen = i, len(termRunes)
		}
	}
	if start < 0 {
		if len(rs) > snippetFallback {
			return string(rs[:snippetFallback])
		}
		return content
	}
	from := max(start-snippetBefore, 0)
	to := min(start+matchLen+snippetAfter, len(rs))
	return string(rs[from:to])
}

// 弹幕速度上限 (message.speed 是 tinyint)
const messageSpeedMax = 100

// nickname / avatar 实际取自登录用户, 前端传的只为兼容旧前端, 不再要求必填
type FAddMessageReq struct {
	Nickname string `json:"nickname"`
	Avatar   string `json:"avatar"`
	Content  string `json:"content" binding:"required"`
	Speed    int    `json:"speed"`
}

// 注意校验用 binding 而不是 validate: 本项目没有注册自定义 validator, Gin 只认 binding tag
type FAddCommentReq struct {
	ReplyUserId int    `json:"reply_user_id" form:"reply_user_id"`
	TopicId     int    `json:"topic_id" form:"topic_id"`
	Content     string `json:"content" form:"content" binding:"required"`
	ParentId    int    `json:"parent_id" form:"parent_id"`
	Type        int    `json:"type" form:"type" binding:"required,min=1,max=3"`
}

type FCommentQuery struct {
	PageQuery
	ReplyUserId int    `json:"reply_user_id" form:"reply_user_id"`
	TopicId     int    `json:"topic_id" form:"topic_id"`
	Content     string `json:"content" form:"content"`
	ParentId    int    `json:"parent_id" form:"parent_id"`
	Type        int    `json:"type" form:"type"`
}

type FArticleQuery struct {
	PageQuery
	CategoryId int `form:"category_id"`
	TagId      int `form:"tag_id"`
}

type ArchiveVO struct {
	ID         int       `json:"id"`
	Title      string    `json:"title"`
	Created_at time.Time `json:"created_at"`
}

// ArchivePageVO 归档分页结果
//
// 除了通用分页字段, 还告诉前端第一个 / 最后一个月份分组是否跨页:
// 直接打开第 N 页时前端拿不到相邻页, 只有后端能判断这两个分组是不是
// 上一页 / 下一页同一个月剩下的, 决定标不标「续」。
type ArchivePageVO struct {
	Total               int64       `json:"total"`                 // 总条数
	List                []ArchiveVO `json:"page_data"`             // 分页数据
	Page                int         `json:"page_num"`              // 当前页码
	Size                int         `json:"page_size"`             // 每页条数
	FirstMonthContinued bool        `json:"first_month_continued"` // 第一个月份分组是否跨页
	LastMonthContinued  bool        `json:"last_month_continued"`  // 最后一个月份分组是否跨页
}

// ArchiveYearVO 归档年份入口: 该年公开文章数, 以及它的第一篇文章落在第几页
type ArchiveYearVO struct {
	Year    string `json:"year"`
	Count   int64  `json:"count"`
	PageNum int    `json:"page_num"`
}

type ArticleSearchVO struct {
	ID        int             `json:"id"`
	Title     string          `json:"title"`
	Content   string          `json:"content"`
	CreatedAt time.Time       `json:"created_at"`
	Category  *model.Category `json:"category,omitempty"`
}

// @Summary 前台首页信息
// @Description 文章数, 分类数, 标签数, 公告与访问量
// @Tags Front
// @Produce json
// @Success 0 {object} Response[model.FrontHomeVO]
// @Router /front/home [get]
func (*Front) GetHomeInfo(c *gin.Context) {
	db := GetDB(c)
	rdb := GetRDB(c)

	// 这 5 个统计数每次请求要跑 5 个 COUNT(*), 首页又是匿名接口:
	// 缓存 1 分钟, 新文章 / 留言最多晚 1 分钟反映到数字上
	data, err := getFrontStatsCache(rdb)
	if err != nil {
		data, err = model.GetFrontCounts(db)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		if err := addFrontStatsCache(rdb, data); err != nil {
			slog.Warn("缓存首页统计失败", "err", err)
		}
	}

	// 配置单独走 config 缓存: 后台改完配置会主动清掉, 不必等统计缓存过期
	gen := cacheGen(rdb, g.CONFIG)
	config, err := getConfigCache(rdb, gen)
	if err != nil || len(config) == 0 {
		config, err = model.GetConfigMap(db)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		if err := addConfigCache(rdb, gen, config); err != nil {
			slog.Warn("缓存博客配置失败", "err", err)
		}
	}
	data.Config = config

	data.ViewCount, _ = rdb.Get(rctx, g.VIEW_COUNT).Int64()

	ReturnSuccess(c, data)
}

// @Summary 前台标签列表
// @Description 获取全部标签
// @Tags Front
// @Produce json
// @Success 0 {object} Response[[]model.TagVO]
// @Router /front/tag/list [get]
func (*Front) GetTagList(c *gin.Context) {
	list, _, err := model.GetTagList(GetDB(c), 1, model.PageSizeAll, "", "", "", false)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}

// @Summary 前台分类列表
// @Description 获取全部分类
// @Tags Front
// @Produce json
// @Success 0 {object} Response[[]model.CategoryVO]
// @Router /front/category/list [get]
func (*Front) GetCategoryList(c *gin.Context) {
	list, _, err := model.GetCategoryList(GetDB(c), 1, model.PageSizeAll, "", "", "", false)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}

// @Summary 前台专栏列表
// @Description 按最近更新时间返回有公开文章的专栏
// @Tags Front
// @Produce json
// @Success 0 {object} Response[[]model.SeriesSummaryVO]
// @Router /front/series/list [get]
func (*Front) GetSeriesList(c *gin.Context) {
	list, err := model.GetSeriesList(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}

// @Summary 前台专栏详情
// @Description 按专栏序号返回该专栏下已发布的文章
// @Tags Front
// @Produce json
// @Param name query string true "专栏名称"
// @Success 0 {object} Response[model.SeriesPageVO]
// @Router /front/series [get]
func (*Front) GetSeriesPage(c *gin.Context) {
	vo, err := model.GetSeriesPage(GetDB(c), c.Query("name"))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, vo)
}

// @Summary 删除自己的评论
// @Description 只能删自己发的评论; 删除顶级评论时会连同它下面的回复一起删除
// @Tags Front
// @Produce json
// @Param id path int true "评论 ID"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /front/comment/{id} [delete]
func (*Front) DeleteMyComment(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		ReturnError(c, g.ErrRequest, userErr("评论 ID 不正确"))
		return
	}
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	db := GetDB(c)
	var comment model.Comment
	if err := db.First(&comment, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			ReturnError(c, g.ErrRequest, userErr("评论不存在"))
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	// 只认评论作者本人: 删除顶级评论会连带删掉别人的回复,
	// 所以不能按「回复列表里每一条单独鉴权」的口径放开
	if comment.UserId != auth.ID {
		ReturnError(c, g.ErrRequest, userErr("只能删除自己的评论"))
		return
	}

	rows, deletedIds, err := model.DeleteComments(db, []int{id})
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	// 与后台删除保持一致: 点赞计数与备份快照一起清, 否则新评论复用 id 会继承旧数据
	cleanCommentCounters(GetRDB(c), deletedIds)
	deleteCounterSnapshots(db, g.COMMENT_LIKE_COUNT, deletedIds)
	deleteCounterSnapshotSetMembers(db, g.COMMENT_USER_LIKE_SET, deletedIds)

	ReturnSuccess(c, rows)
}

// @Summary 前台留言列表
// @Description 只返回审核通过的最近 500 条留言, 不含发送者 IP 和属地
// @Tags Front
// @Produce json
// @Success 0 {object} Response[[]model.PublicMessage]
// @Router /front/message/list [get]
func (*Front) GetMessageList(c *gin.Context) {
	list, err := model.GetPublicMessages(GetDB(c), model.PublicMessageLimit)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}

// @Summary 前台友链列表
// @Description 获取全部友链
// @Tags Front
// @Produce json
// @Success 0 {object} Response[[]model.FriendLink]
// @Router /front/link/list [get]
func (*Front) GetLinkList(c *gin.Context) {
	list, _, err := model.GetLinkList(GetDB(c), 1, model.PageSizeAll, "")
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, list)
}

// @Summary 前台说说列表
// @Description 只返回公开的说说, 置顶排前面, 带评论数
// @Tags Front
// @Produce json
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.TalkVO]]
// @Router /front/talk/list [get]
func (*Front) GetTalkList(c *gin.Context) {
	var query PageQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	list, total, err := model.GetBlogTalkList(GetDB(c), query.Page, query.Size)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, PageResult[model.TalkVO]{
		Total: total,
		List:  list,
		Size:  query.Size,
		Page:  query.Page,
	})
}

// @Summary 前台说说详情
// @Description 私密说说当作不存在
// @Tags Front
// @Produce json
// @Param id path int true "说说 ID"
// @Success 0 {object} Response[model.TalkVO]
// @Router /front/talk/{id} [get]
func (*Front) GetTalk(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	talk, err := model.GetBlogTalk(GetDB(c), id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		ReturnError(c, g.ErrResourceNotExist, userErr("说说不存在或已设为私密"))
		return
	}
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, talk)
}

/*
以下接口需要登录
*/
// TODO: 添加自定义头像和昵称留言功能（即可以不登录留言）
// @Summary 新增留言
// @Description 新增留言, 需要登录, 是否需要审核取决于博客配置
// @Tags Front
// @Accept json
// @Produce json
// @Param form body FAddMessageReq true "新增留言"
// @Success 0 {object} Response[model.Message]
// @Security ApiKeyAuth
// @Router /front/message [post]
func (*Front) SaveMessage(c *gin.Context) {
	var req FAddMessageReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	req.Content = template.HTMLEscapeString(req.Content)
	if err := requireNotBlank("留言内容", req.Content); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	// 按库里的列宽校验 (转义后的长度): 超长时 MySQL 报「数据库错误」, SQLite 则不设上限。
	// 昵称和头像取自登录用户, 不用前端传的, 这里只管内容
	if msg := tooLong(map[string]fieldLimit{"留言": {req.Content, messageContentMax}}); msg != "" {
		ReturnError(c, g.ErrRequest, userErr(msg))
		return
	}
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}
	db := GetDB(c)
	info := auth.UserInfo
	// 弹幕速度存在 tinyint 里, 超出范围 MySQL 直接报「数据库错误」; 前台不传, 只防异常值
	req.Speed = min(max(req.Speed, 0), messageSpeedMax)

	// 轻量反垃圾: 链接太多直接拒绝; 同一昵称 5 分钟内重复内容不重复入库
	// 昵称要用登录用户的: 原来用请求里的 nickname, 随手改一下就能绕过去重
	if model.TooManyLinks(req.Content) {
		ReturnError(c, g.ErrRequest, userErr("留言里的链接太多，请精简后再发"))
		return
	}
	if dup, err := model.HasRecentDuplicateMessage(db, info.Nickname, req.Content); err != nil {
		slog.Warn("检查重复留言失败", "err", err)
	} else if dup {
		ReturnError(c, g.ErrRequest, userErr("刚刚已经发过相同的内容了"))
		return
	}

	ipAddress := utils.IP.GetIpAddress(c)
	ipSource := utils.IP.GetIpSource(ipAddress)
	// 留言要读留言自己的审核开关, 之前读的是评论的开关, 后台设置里的 is_message_review 根本没人用
	isReview := model.GetConfigBool(db, g.CONFIG_IS_MESSAGE_REVIEW)

	message, err := model.SaveMessage(db, info.Nickname, info.Avatar, req.Content, ipAddress, ipSource, req.Speed, isReview)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, message)
}

// 保存评论（只能新增，不能编辑）
// TODO: 添加自定义头像和昵称留言功能（即可以不登录评论）
// TODO: HTMLUtil.Filter 过滤 HTML 元素中的字符串...
// @Summary 新增评论
// @Description 新增评论或回复评论, 需要登录
// @Tags Front
// @Accept json
// @Produce json
// @Param form body FAddCommentReq true "新增评论"
// @Success 0 {object} Response[model.Comment]
// @Security ApiKeyAuth
// @Router /front/comment [post]
func (*Front) SaveComment(c *gin.Context) {
	var req FAddCommentReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	// 过滤评论内容，防止XSS攻击
	req.Content = template.HTMLEscapeString(req.Content)
	if err := requireNotBlank("评论内容", req.Content); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if msg := tooLong(map[string]fieldLimit{"评论": {req.Content, commentContentMax}}); msg != "" {
		ReturnError(c, g.ErrRequest, userErr(msg))
		return
	}
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}
	db := GetDB(c)

	// 轻量反垃圾: 链接太多直接拒绝; 同一账号 5 分钟内重复内容不重复入库
	if model.TooManyLinks(req.Content) {
		ReturnError(c, g.ErrRequest, userErr("评论里的链接太多，请精简后再发"))
		return
	}
	if dup, err := model.HasRecentDuplicateComment(db, auth.ID, req.Content); err != nil {
		slog.Warn("检查重复评论失败", "err", err)
	} else if dup {
		ReturnError(c, g.ErrRequest, userErr("刚刚已经发过相同的内容了"))
		return
	}

	/*
		这个开关的语义是「免审核」, 不是「要审核」:
		  true  → 新评论直接 IsReview = true, 前台立刻可见
		  false → IsReview = false, 要在后台点「通过」才可见(那一刻才补发站内通知)

		key 叫 is_comment_review, 读起来像「需要审核」, 但后台设置页的选项(true 对应
		「关闭审核」)和前台查询(WHERE is_review = true 才展示)都按上面这套走, 整条链是自洽的。
		别看着名字就把它取反 —— 那会把所有新评论藏起来。
	*/
	isReview := model.GetConfigBool(db, g.CONFIG_IS_COMMENT_REVIEW)

	var comment *model.Comment
	var err error

	// 评论对象要先校验: 主题必须公开存在, 回复必须挂在顶级评论下且回复的人在楼里
	if req.ReplyUserId == 0 {
		open, err := model.IsTopicOpen(db, req.Type, req.TopicId)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		if !open {
			ReturnError(c, g.ErrRequest, userErr("评论的内容不存在或不允许评论"))
			return
		}
	} else if err := model.CheckReplyTarget(db, req.ParentId, req.ReplyUserId); err != nil {
		if errors.Is(err, model.ErrCommentTarget) {
			ReturnError(c, g.ErrRequest, userErr("回复的评论不存在或不允许回复"))
		} else {
			ReturnError(c, g.ErrDbOp, err)
		}
		return
	}

	if req.ReplyUserId == 0 {
		comment, err = model.AddComment(db, auth.ID, req.Type, req.TopicId, req.Content, isReview)
	} else {
		comment, err = model.ReplyComment(db, auth.ID, req.ReplyUserId, req.ParentId, req.Content, isReview)
	}

	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 站内通知: 写失败不影响发评论本身, 只记日志
	// 邮件提醒是可选的补充, 没开开关或没配 SMTP 时内部直接跳过
	notification, err := model.NotifyOnComment(db, comment)
	if err != nil {
		slog.Warn("写站内通知失败", "err", err, "comment_id", comment.ID)
	} else {
		notifyCommentEmail(c, notification)
	}

	ReturnSuccess(c, comment)
}

// @Summary 前台评论列表
// @Description 顶级评论列表, 每条最多带 3 条回复
// @Tags Front
// @Produce json
// @Param topic_id query int false "主题 ID(文章/说说)"
// @Param type query int false "评论类型(1-文章 2-友链 3-说说)"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.CommentVO]]
// @Router /front/comment/list [get]
func (*Front) GetCommentList(c *gin.Context) {
	var query FCommentQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	db := GetDB(c)
	rdb := GetRDB(c)

	// 私密 / 草稿 / 已删除的主题不展示评论 (猜到 id 也读不到);
	// type 为文章或说说却不带 topic_id 时原来会把所有文章的评论混在一起返回, 同样挡掉
	// (不带 type 同理, 前台总会带上)
	open, err := model.IsTopicOpen(db, query.Type, query.TopicId)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if !open {
		ReturnSuccess(c, PageResult[model.CommentVO]{List: []model.CommentVO{}, Size: query.Size, Page: query.Page})
		return
	}

	data, total, err := model.GetCommentVOList(db, query.Page, query.Size, query.TopicId, query.Type)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 顶层评论和它们的回复一起取点赞数: 以前只取了顶层的,
	// 回复的 like_count 恒为 0, 展开更多之后又会变成真实值
	ids := make([]int, 0, len(data))
	for i := range data {
		ids = append(ids, data[i].ID)
		for _, reply := range data[i].ReplyList {
			ids = append(ids, reply.ID)
		}
	}
	likeCountMap := hashCounts(rdb, g.COMMENT_LIKE_COUNT, ids)
	for i := range data {
		data[i].LikeCount = likeCountMap[data[i].ID]
		for j := range data[i].ReplyList {
			data[i].ReplyList[j].LikeCount = likeCountMap[data[i].ReplyList[j].ID]
		}
	}

	ReturnSuccess(c, PageResult[model.CommentVO]{
		List:  data,
		Total: total,
		Size:  query.Size,
		Page:  query.Page,
	})
}

// @Summary 获取评论的回复列表
// @Description 根据评论 ID 分页查询其回复
// @Tags Front
// @Produce json
// @Param comment_id path int true "评论 ID"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[[]model.CommentVO]
// @Router /front/comment/replies/{comment_id} [get]
func (*Front) GetReplyListByCommentId(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("comment_id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	var query PageQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	db := GetDB(c)
	rdb := GetRDB(c)

	if open, err := model.IsCommentTopicOpen(db, id); err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	} else if !open {
		ReturnSuccess(c, []model.CommentVO{})
		return
	}

	replyList, err := model.GetCommentReplyList(db, id, query.Page, query.Size)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ids := make([]int, 0, len(replyList))
	for _, reply := range replyList {
		ids = append(ids, reply.ID)
	}
	likeCountMap := hashCounts(rdb, g.COMMENT_LIKE_COUNT, ids)

	data := make([]model.CommentVO, 0, len(replyList))
	for _, reply := range replyList {
		vo := model.NewCommentVO(reply)
		vo.LikeCount = likeCountMap[reply.ID]
		data = append(data, vo)
	}

	ReturnSuccess(c, data)
}

// @Summary 我的评论
// @Description 当前用户在公开文章下审核通过的评论和回复, 带上文章标题
// @Tags Front
// @Produce json
// @Param keyword query string false "按文章标题或评论内容搜索"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.MyCommentVO]]
// @Security ApiKeyAuth
// @Router /front/comment/my [get]
func (*Front) GetMyCommentList(c *gin.Context) {
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}
	var query struct {
		PageQuery
		Keyword string `form:"keyword"`
	}
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()
	if !checkFilterKeyword(c, query.Keyword) {
		return
	}

	list, total, err := model.GetMyArticleCommentList(GetDB(c), auth.ID, query.Keyword, query.Page, query.Size)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, PageResult[model.MyCommentVO]{
		Size:  query.Size,
		Page:  query.Page,
		Total: total,
		List:  list,
	})
}

// @Summary 定位评论所在的页
// @Description 站内通知需要知道一条评论在顶级评论的第几页、回复挂在哪个顶级评论下; 只返回审核通过的评论
// @Tags Front
// @Produce json
// @Param comment_id path int true "评论 ID"
// @Param page_size query int false "回复每页数量"
// @Param top_page_size query int false "顶级评论每页数量"
// @Success 0 {object} Response[model.CommentLocateVO]
// @Router /front/comment/locate/{comment_id} [get]
func (*Front) LocateComment(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("comment_id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	var query struct {
		PageQuery
		TopSize int `form:"top_page_size" binding:"omitempty,min=1,max=100"`
	}
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	vo, err := model.LocateComment(GetDB(c), id, query.Size, query.TopSize)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		// 评论被删 / 未审核: 返回空, 前台放弃定位, 不当作错误弹提示
		ReturnSuccess(c, nil)
		return
	}
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, vo)
}

// @Summary 点赞评论
// @Description 点赞/取消点赞评论, 需要登录
// @Tags Front
// @Produce json
// @Param comment_id path int true "评论 ID"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /front/comment/like/{comment_id} [post]
func (*Front) LikeComment(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("comment_id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	rdb := GetRDB(c)
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	// 评论必须前台可见 (存在 + 已过审 + 主题开放, 回复还要求父评论过审):
	// 以前只校验存在, 未过审的评论可以先被点上赞, 审核通过时直接带着刷好的
	// 点赞数出现在前台; 私密文章下的评论也会被写进点赞集合
	if _, err := model.GetVisibleComment(GetDB(c), id); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			ReturnError(c, g.ErrRequest, userErr("评论不存在"))
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 记录某个用户已经对某个评论点过赞
	commentLikeUserKey := g.COMMENT_USER_LIKE_SET + strconv.Itoa(auth.ID)
	// 用 SRem / SAdd 的返回值判断"这次真的改变了集合没有":
	// 原来先 SIsMember 再改, 并发双击两次判断都会说"没点过", 计数被加两次
	if rdb.SRem(rctx, commentLikeUserKey, id).Val() == 1 {
		decrLikeCount(rdb, g.COMMENT_LIKE_COUNT, id)
	} else if rdb.SAdd(rctx, commentLikeUserKey, id).Val() == 1 {
		rdb.HIncrBy(rctx, g.COMMENT_LIKE_COUNT, strconv.Itoa(id), 1)
	}

	ReturnSuccess(c, nil)
}

// 点赞数减一, 但不允许减成负数: 用户集合被清掉、计数从备份恢复时会出现不成对的情况
func decrLikeCount(rdb *redis.Client, key string, id int) {
	member := strconv.Itoa(id)
	n, err := rdb.HIncrBy(rctx, key, member, -1).Result()
	if err == nil && n < 0 {
		rdb.HSet(rctx, key, member, 0)
	}
}

/*
文章相关接口
*/

// @Summary 随机文章
// @Description 随机返回一篇公开文章的 id, 前台「随便逛逛」用; 没有公开文章时返回参数错误
// @Tags Front
// @Produce json
// @Success 0 {object} Response[any]
// @Router /front/article/random [get]
func (*Front) GetRandomArticle(c *gin.Context) {
	id, err := model.GetRandomPublicArticleID(GetDB(c))
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			ReturnError(c, g.ErrRequest, userErr("还没有公开文章"))
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, gin.H{"id": id})
}

// @Summary 前台文章列表
// @Description 只返回公开且不在回收站的文章; content 是去掉代码块后截断的开头部分, 只够做摘要
// @Tags Front
// @Produce json
// @Param category_id query int false "分类 ID"
// @Param tag_id query int false "标签 ID"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.Article]]
// @Router /front/article/list [get]
func (*Front) GetArticleList(c *gin.Context) {
	var query FArticleQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	list, total, err := model.GetBlogArticleList(GetDB(c), query.Page, query.Size, query.CategoryId, query.TagId)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 列表卡片只显示两行摘要, 不用把整篇 Markdown 都传下去;
	// 阅读时长要按完整正文算, 摘要只有开头 400 字, 算出来每篇都是 1 分钟
	for i := range list {
		list[i].ReadingMinutes = articleReadingMinutes(list[i].Content)
		list[i].Content = listExcerpt(list[i].Content)
	}

	// 以前把 total 丢掉只返回当页数据, 前台拿不到总数也就做不了分页,
	// 分类/标签下超过一页的文章等于没有入口能看到
	ReturnSuccess(c, PageResult[model.Article]{
		Page:  query.Page,
		Size:  query.Size,
		Total: total,
		List:  list,
	})
}

// @Summary 前台文章详情
// @Description 文章详情, 附带上下篇/推荐/最新文章与点赞浏览评论数, 同一访客一小时内只计一次浏览量
// @Tags Front
// @Produce json
// @Param id path int true "文章 ID"
// @Success 0 {object} Response[model.BlogArticleVO]
// @Router /front/article/{id} [get]
func (*Front) GetArticleInfo(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	db := GetDB(c)
	rdb := GetRDB(c)

	// 文章详情
	val, err := model.GetBlogArticle(db, id)
	// 不存在 / 私密 / 在回收站: 以前当成「数据库操作异常」返回, 前台弹一条红色报错停在空白页
	if errors.Is(err, gorm.ErrRecordNotFound) {
		ReturnError(c, g.ErrResourceNotExist, userErr("文章不存在或已设为私密"))
		return
	}
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	article := model.BlogArticleVO{Article: *val}

	// 推荐文章（6篇）
	article.RecommendArticles, err = model.GetRecommendList(db, id, val.CategoryId, 6)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 最新文章（5篇）
	article.NewestArticles, err = model.GetNewestList(db, 5)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 同专栏文章: 文章页据此显示系列目录和上下篇
	article.SeriesArticles, err = model.GetSeriesArticles(db, val.Series)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 更新文章浏览量: 同一访客在 articleViewInterval 内重复访问只算一次,
	// 否则刷新页面就能刷量。SetNX 成功说明是这个窗口里的首次访问。
	viewKey := g.ARTICLE_VIEW_VISITOR + strconv.Itoa(id) + ":" + visitorFingerprint(c)
	first, err := rdb.SetNX(rctx, viewKey, 1, articleViewInterval).Result()
	if err != nil {
		// Redis 异常时宁可多计一次, 也不要让浏览量停止统计
		slog.Warn("文章浏览去重失败, 本次直接计数", "article_id", id, "err", err)
	}
	if first || err != nil {
		rdb.ZIncrBy(rctx, g.ARTICLE_VIEW_COUNT, 1, strconv.Itoa(id))
	}

	// 上一篇文章
	article.LastArticle, err = model.GetLastArticle(db, id)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 下一篇文章
	article.NextArticle, err = model.GetNextArticle(db, id)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 点赞量, 浏览量
	article.ViewCount = int64(rdb.ZScore(rctx, g.ARTICLE_VIEW_COUNT, strconv.Itoa(id)).Val())
	likeCount, _ := strconv.Atoi(rdb.HGet(rctx, g.ARTICLE_LIKE_COUNT, strconv.Itoa(id)).Val())
	article.LikeCount = int64(likeCount)

	// 评论数量
	article.CommentCount, err = model.GetArticleCommentCount(db, id)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 收藏数: 公开信息, 匿名也展示
	article.FavoriteCount, err = model.CountArticleFavorites(db, id)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 已登录用户: 带上是否已收藏, 前台据此决定按钮状态 (匿名访问不需要查)
	if auth, authErr := CurrentUserAuth(c); authErr == nil && auth != nil {
		favorite, favErr := model.IsArticleFavorite(db, auth.ID, id)
		if favErr != nil {
			ReturnError(c, g.ErrDbOp, favErr)
			return
		}
		article.IsFavorite = favorite
	}

	ReturnSuccess(c, article)
}

// @Summary 前台文章归档
// @Description 按时间归档的文章列表
// @Tags Front
// @Produce json
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[ArchivePageVO]
// @Router /front/article/archive [get]
func (*Front) GetArchiveList(c *gin.Context) {
	var query FArticleQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	list, total, err := model.GetBlogArticleArchiveList(GetDB(c), query.Page, query.Size)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	archives := make([]ArchiveVO, 0)
	for _, article := range list {
		archives = append(archives, ArchiveVO{
			ID:         article.ID,
			Title:      article.Title,
			Created_at: article.CreatedAt,
		})
	}

	// 空页时没有月份分组, 两个标记都按 false 返回
	var firstContinued, lastContinued bool
	if len(list) > 0 {
		firstContinued, lastContinued, err = model.GetArchiveMonthContinuation(GetDB(c), list[0], list[len(list)-1])
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
	}

	ReturnSuccess(c, ArchivePageVO{
		Total:               total,
		List:                archives,
		Page:                query.Page,
		Size:                query.Size,
		FirstMonthContinued: firstContinued,
		LastMonthContinued:  lastContinued,
	})
}

// @Summary 前台归档年份
// @Description 每个年份的公开文章数, 以及第一篇文章所在的页码; 归档页据此提供按年跳转
// @Tags Front
// @Produce json
// @Param page_size query int false "归档每页条数, 默认 50, 用来算年份所在页码"
// @Success 0 {object} Response[[]ArchiveYearVO]
// @Router /front/article/archive/years [get]
func (*Front) GetArchiveYears(c *gin.Context) {
	size := 50
	if raw := c.Query("page_size"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 || n > 100 {
			ReturnError(c, g.ErrRequest, userErr("每页条数需在 1 到 100 之间"))
			return
		}
		size = n
	}

	counts, err := model.GetArchiveYearCounts(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	years := make([]ArchiveYearVO, 0, len(counts))
	// counts 已按年份倒序: 比当前年份新的文章数就是前面几项之和
	newer := 0
	for _, row := range counts {
		years = append(years, ArchiveYearVO{
			Year:    row.Year,
			Count:   row.Count,
			PageNum: newer/size + 1,
		})
		newer += int(row.Count)
	}

	ReturnSuccess(c, years)
}

// @Summary 点赞文章
// @Description 点赞/取消点赞文章, 需要登录
// @Tags Front
// @Produce json
// @Param article_id path int true "文章 ID"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /front/article/like/{article_id} [post]
func (*Front) LikeArticle(c *gin.Context) {
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	articleId, err := strconv.Atoi(c.Param("article_id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	// 文章必须存在且公开: 以前不校验, 可以拿任意 id 刷计数
	if ok, err := model.IsArticlePublic(GetDB(c), articleId); err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	} else if !ok {
		ReturnError(c, g.ErrRequest, userErr("文章不存在"))
		return
	}

	rdb := GetRDB(c)

	// 记录某个用户已经对某个文章点过赞
	articleLikeUserKey := g.ARTICLE_USER_LIKE_SET + strconv.Itoa(auth.ID)
	// SRem / SAdd 的返回值表示这次是否真的改了集合, 用它决定计数, 避免并发重复加减
	if rdb.SRem(rctx, articleLikeUserKey, articleId).Val() == 1 {
		decrLikeCount(rdb, g.ARTICLE_LIKE_COUNT, articleId)
	} else if rdb.SAdd(rctx, articleLikeUserKey, articleId).Val() == 1 {
		rdb.HIncrBy(rctx, g.ARTICLE_LIKE_COUNT, strconv.Itoa(articleId), 1)
	}

	ReturnSuccess(c, nil)
}

// @Summary 我赞过的文章
// @Description 从登录用户的点赞集合取文章 id, 只返回公开且未删除的, 按发布时间倒序
// @Tags Front
// @Produce json
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.Article]]
// @Security ApiKeyAuth
// @Router /front/article/liked [get]
func (*Front) GetLikedArticleList(c *gin.Context) {
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	var query FArticleQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	// 点赞集合里存的是字符串 id; 坏值跳过, 不让一条脏数据把整页打回错误
	values := GetRDB(c).SMembers(rctx, g.ARTICLE_USER_LIKE_SET+strconv.Itoa(auth.ID)).Val()
	ids := make([]int, 0, len(values))
	for _, value := range values {
		id, err := strconv.Atoi(value)
		if err != nil || id <= 0 {
			continue
		}
		ids = append(ids, id)
	}

	list, total, err := model.GetLikedArticleList(GetDB(c), ids, query.Page, query.Size)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, PageResult[model.Article]{
		Page:  query.Page,
		Size:  query.Size,
		Total: total,
		List:  list,
	})
}

// 搜索关键字最多多少个字, 与前台输入框的 maxlength 一致
const searchKeywordMaxRunes = 100

/*
规整搜索关键字: 去掉首尾空白, 超过长度就直接拒绝。

以前关键字原样进 LIKE 和高亮逻辑, 直接调接口传一个几十万字的字符串,
每次都要按关键字长度扫一遍正文; 前端输入框限了长度也拦不住脚本请求。
这里返回 400 而不是悄悄截断, 否则用户看到的搜索结果和输入的关键字对不上。
*/
func normalizeSearchKeyword(raw string) (string, error) {
	keyword := strings.TrimSpace(foldFullWidth(raw))
	if utf8.RuneCountInString(keyword) > searchKeywordMaxRunes {
		return "", userErr(fmt.Sprintf("搜索关键字不能超过 %d 个字", searchKeywordMaxRunes))
	}
	return keyword, nil
}

/*
把全角 ASCII 和全角空格折成半角。

中文输入法在中文状态下打英文 / 数字会得到全角字符 ("ｇｉｎ"、"１２３"),
数据库里存的是半角, 直接 LIKE 永远搜不到。全角空格也顺手折成普通空格,
SplitSearchTerms 才能按词拆开。
*/
func foldFullWidth(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch {
		case r == 0x3000: // 全角空格
			b.WriteRune(' ')
		case r >= 0xFF01 && r <= 0xFF5E: // 全角 ASCII 区
			b.WriteRune(r - 0xFEE0)
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

// @Summary 搜索文章
// @Description 按关键字搜索标题和内容, 命中处高亮
// @Tags Front
// @Produce json
// @Param keyword query string false "搜索关键字"
// @Success 0 {object} Response[[]ArticleSearchVO]
// @Router /front/article/search [get]
func (*Front) SearchArticle(c *gin.Context) {
	result := make([]ArticleSearchVO, 0)

	keyword, err := normalizeSearchKeyword(c.Query("keyword"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if keyword == "" {
		ReturnSuccess(c, result)
		return
	}

	db := GetDB(c)

	articleList, err := model.SearchArticle(db, keyword, searchResultLimit)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, buildArticleSearchVO(articleList, keyword))
}

type SearchArticleQuery struct {
	PageQuery
	Keyword string `form:"keyword"`
	// 只搜某个分类 / 标签; 0 表示不限
	CategoryId int `form:"category_id"`
	TagId      int `form:"tag_id"`
	// 只搜某个专栏; 空表示不限
	Series string `form:"series"`
	// new: 按发布时间倒序; 其余按相关度
	Sort string `form:"sort"`
	// 发布时间范围, 格式 2006-01-02, 起止都含当天
	DateFrom string `form:"date_from"`
	DateTo   string `form:"date_to"`
}

const searchDateLayout = "2006-01-02"

// 解析发布日期范围。结束日按次日零点做开区间, 这样用户选 12-01 能包含当天的文章。
//
// 必须按服务器本地时区解析: 库里存的是本地墙上时间 (DSN 带 loc=Local,
// 驱动会把绑定参数换算到 Local 再写进 DATETIME)。time.Parse 得到的是 UTC,
// 在东八区服务器上会被换成当天 08:00, 上午发布的文章就查不到了。
func parseDateRange(from, to string) (time.Time, time.Time, error) {
	var start time.Time
	if from != "" {
		day, err := time.ParseInLocation(searchDateLayout, from, time.Local)
		if err != nil {
			return time.Time{}, time.Time{}, userErr("开始日期格式不正确")
		}
		start = day
	}
	var end time.Time
	if to != "" {
		day, err := time.ParseInLocation(searchDateLayout, to, time.Local)
		if err != nil {
			return time.Time{}, time.Time{}, userErr("结束日期格式不正确")
		}
		end = day.AddDate(0, 0, 1)
	}
	if !start.IsZero() && !end.IsZero() && !start.Before(end) {
		return time.Time{}, time.Time{}, userErr("开始日期不能晚于结束日期")
	}
	return start, end, nil
}

// @Summary 搜索文章(分页)
// @Description 独立搜索页用: 按关键字分页搜索标题和内容, 命中处高亮
// @Tags Front
// @Produce json
// @Param keyword query string false "搜索关键字"
// @Param category_id query int false "只搜该分类, 不传为全部"
// @Param tag_id query int false "只搜该标签, 不传为全部"
// @Param series query string false "只搜该专栏, 不传为全部"
// @Param sort query string false "排序: new 为最新发布, 不传按相关度"
// @Param date_from query string false "发布起始日期, 格式 2006-01-02, 含当天"
// @Param date_to query string false "发布截止日期, 格式 2006-01-02, 含当天"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[ArticleSearchVO]]
// @Router /front/article/search/page [get]
func (*Front) SearchArticlePage(c *gin.Context) {
	var query SearchArticleQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	keyword, err := normalizeSearchKeyword(query.Keyword)
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	dateFrom, dateTo, err := parseDateRange(query.DateFrom, query.DateTo)
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	list := make([]ArticleSearchVO, 0)
	var total int64
	if keyword != "" {
		articles, count, err := model.SearchArticlePage(GetDB(c), keyword, query.CategoryId, query.TagId, strings.TrimSpace(query.Series), query.Sort, dateFrom, dateTo, query.Page, query.Size)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		list = buildArticleSearchVO(articles, keyword)
		total = count
	}

	ReturnSuccess(c, PageResult[ArticleSearchVO]{
		List:  list,
		Total: total,
		Size:  query.Size,
		Page:  query.Page,
	})
}

// 把搜到的文章转成结果项: 截取关键字附近的正文并高亮
func buildArticleSearchVO(articleList []model.Article, keyword string) []ArticleSearchVO {
	result := make([]ArticleSearchVO, 0, len(articleList))
	for _, article := range articleList {
		content := searchSnippet(article.Content, keyword)
		result = append(result, ArticleSearchVO{
			ID:        article.ID,
			Title:     highlightKeyword(article.Title, keyword),
			Content:   highlightKeyword(content, keyword),
			CreatedAt: article.CreatedAt,
			Category:  article.Category,
		})
	}
	return result
}

// 列表摘要保留的字符数: 前台去掉 Markdown 记号后最多显示两三行, 留足余量
const listExcerptRunes = 400

var fencedCodeRe = regexp.MustCompile("(?s)```.*?```")
var htmlTagRe = regexp.MustCompile("<[^>]*>")

// 阅读时长: 和前台 utils/reading.js 同一口径 —— 去掉 HTML 标签和空白后
// 按 400 字 / 分钟估算, 至少 1 分钟。列表接口必须在截断摘要之前调用。
func articleReadingMinutes(content string) int {
	text := htmlTagRe.ReplaceAllString(content, "")
	text = strings.ReplaceAll(text, "&nbsp;", " ")
	text = strings.Join(strings.Fields(text), "")
	n := utf8.RuneCountInString(text)
	return max(1, (n+399)/400)
}

// 文章列表用的正文开头: 先去掉代码块 (开头就是大段代码的文章也能摘出文字),
// 剩下的 ``` 只可能是没闭合的代码块, 从它开始切掉; 最后按字符 (不是字节) 截断
func listExcerpt(content string) string {
	text := fencedCodeRe.ReplaceAllString(content, " ")
	if i := strings.Index(text, "```"); i >= 0 {
		text = text[:i]
	}
	if runes := []rune(text); len(runes) > listExcerptRunes {
		text = string(runes[:listExcerptRunes])
	}
	return text
}

// 和 model 里的列宽一致: message.content varchar(255), comment.content varchar(500)。
// 按字符数算 (MySQL utf8mb4 的 varchar(n) 是 n 个字符)
const (
	messageContentMax = 255
	commentContentMax = 500
)

type fieldLimit struct {
	value string
	max   int
}

// 返回第一个超长字段的提示; 都不超长返回空串。
// 内容已经 HTML 转义过, 引号、尖括号会变长, 所以提示里不写具体字数, 只说太长
func tooLong(fields map[string]fieldLimit) string {
	names := make([]string, 0, len(fields))
	for name := range fields {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		if f := fields[name]; utf8.RuneCountInString(f.value) > f.max {
			return name + "太长了，请精简后再发"
		}
	}
	return ""
}
