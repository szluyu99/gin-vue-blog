package handle

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

type Article struct{}

// 文章标题 / 分类名 / 标签名 / 专栏名的列宽, 超长时 MySQL 直接报「数据库错误」
const (
	articleTitleMax = 100
	categoryNameMax = 20
	tagNameMax      = 20
	seriesNameMax   = 50
)

// 导入文章的限制: 正文会整个读进内存, 所以要有大小上限。
// WordPress 导出文件带分类/标签/多篇文章, 给大一点的上限。
const (
	maxImportSize    = 5 << 20
	maxWordPressSize = 20 << 20
)

// 批量导出的上限: 选中的文章正文会整个读进内存, 一次导太多会占满后端
const maxExportCount = 500

var allowedImportExt = map[string]bool{
	".md":       true,
	".markdown": true,
	".xml":      true,
}

type SoftDeleteReq struct {
	Ids      []int `json:"ids"`
	IsDelete bool  `json:"is_delete"`
}

type AddOrEditArticleReq struct {
	ID          int    `json:"id"`
	Title       string `json:"title" binding:"required"`
	Desc        string `json:"desc"`
	Content     string `json:"content"` // 草稿允许为空, 发布时在 handler 里校验
	Img         string `json:"img"`
	Type        int    `json:"type" binding:"required,min=1,max=3"`   // 类型: 1-原创 2-转载 3-翻译
	Status      int    `json:"status" binding:"required,min=1,max=4"` // 状态: 1-公开 2-私密 3-草稿 4-定时
	IsTop       bool   `json:"is_top"`
	OriginalUrl string `json:"original_url"`
	// 定时发布时间, 只有 status=4 时使用; 到点前前台看不到这篇文章
	PublishAt *time.Time `json:"publish_at"`
	// 专栏名称留空表示不属于专栏; 序号决定同专栏里的阅读顺序
	Series      string `json:"series"`
	SeriesOrder int    `json:"series_order"`

	TagNames     []string `json:"tag_names"`
	CategoryName string   `json:"category_name"`
}

// TODO: 添加对标签数组的查询
type ArticleQuery struct {
	PageQuery
	Title      string `form:"title"`
	CategoryId int    `form:"category_id"`
	TagId      int    `form:"tag_id"`
	Type       int    `form:"type"`
	Status     int    `form:"status"`
	IsDelete   *bool  `form:"is_delete"`
	Series     string `form:"series"`
	// 排序: created 最新创建, updated 最近更新, 其余为置顶优先
	Sort string `form:"sort"`
	// 创建日期范围, 格式 2006-01-02, 起止都含当天
	DateFrom string `form:"date_from"`
	DateTo   string `form:"date_to"`
}

type UpdateArticleTopReq struct {
	ID    int  `json:"id"`
	IsTop bool `json:"is_top"`
}

type ArticleVO struct {
	model.Article

	LikeCount     int   `json:"like_count" gorm:"-"`
	ViewCount     int   `json:"view_count" gorm:"-"`
	CommentCount  int   `json:"comment_count" gorm:"-"`
	FavoriteCount int64 `json:"favorite_count" gorm:"-"`
}

// @Summary 新增或编辑文章
// @Description 新增或编辑文章, 分类和标签不存在时按名称自动创建
// @Tags Article
// @Accept json
// @Produce json
// @Param form body AddOrEditArticleReq true "新增或编辑文章"
// @Success 0 {object} Response[model.Article]
// @Security ApiKeyAuth
// @Router /article [post]
func (*Article) SaveOrUpdate(c *gin.Context) {
	var req AddOrEditArticleReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	if err := requireTrimmed("标题", &req.Title); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	// 草稿可以先不写正文: 新建一篇空草稿是正常用法。
	// 发布(公开/私密/定时)则必须有正文, 否则前台会出现一张空文章
	if req.Status != model.STATUS_DRAFT {
		if err := requireNotBlank("正文", req.Content); err != nil {
			ReturnError(c, g.ErrRequest, err)
			return
		}
	}
	// 定时发布必须有未来的时间点; 其他状态清掉时间, 免得之后误转成定时
	if req.Status == model.STATUS_SCHEDULED {
		if req.PublishAt == nil || !req.PublishAt.After(time.Now()) {
			ReturnError(c, g.ErrRequest, userErr("定时发布时间必须晚于当前时间"))
			return
		}
		// 后台提交的是 UTC 时间; SQLite 按带偏移的文本存时间, 若这里原样保存,
		// 到点判断是字符串比较, +00:00 会比 +08:00 的本地时间早 8 小时命中。
		// 统一转成本地时区再入库, 和 created_at 的存储习惯一致
		local := req.PublishAt.In(time.Local)
		req.PublishAt = &local
	} else {
		req.PublishAt = nil
	}
	// 分类 / 标签 / 专栏按名称关联, 带首尾空白会造出「前端」和「前端 」两个
	req.CategoryName = strings.TrimSpace(req.CategoryName)
	req.Series = strings.TrimSpace(req.Series)
	if req.SeriesOrder < 0 {
		req.SeriesOrder = 0
	}
	for i := range req.TagNames {
		req.TagNames[i] = strings.TrimSpace(req.TagNames[i])
	}

	// 标题 varchar(100)、分类 / 标签名 varchar(20): 超长时 MySQL 报「数据库错误」,
	// 保存到一半才失败还不好说是哪个字段, 在入口按列宽拦下来
	if msg := tooLong(map[string]fieldLimit{
		"标题": {req.Title, articleTitleMax},
		"分类": {req.CategoryName, categoryNameMax},
		"专栏": {req.Series, seriesNameMax},
	}); msg != "" {
		ReturnError(c, g.ErrRequest, userErr(msg))
		return
	}
	for _, name := range req.TagNames {
		if msg := tooLong(map[string]fieldLimit{"标签": {name, tagNameMax}}); msg != "" {
			ReturnError(c, g.ErrRequest, userErr(msg))
			return
		}
	}

	db := GetDB(c)
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	if req.Img == "" {
		req.Img = model.GetConfig(db, g.CONFIG_ARTICLE_COVER) // 默认图片
	}

	if req.Type == 0 {
		req.Type = 1 // 默认为原创
	}

	article := model.Article{
		Model:       model.Model{ID: req.ID},
		Title:       req.Title,
		Desc:        req.Desc,
		Content:     req.Content,
		Img:         req.Img,
		Type:        req.Type,
		Status:      req.Status,
		OriginalUrl: req.OriginalUrl,
		PublishAt:   req.PublishAt,
		Series:      req.Series,
		SeriesOrder: req.SeriesOrder,
		IsTop:       req.IsTop,
		UserId:      auth.ID,
	}

	err := model.SaveOrUpdateArticle(db, &article, req.CategoryName, req.TagNames)
	if err != nil {
		// 更新一个不存在的 id 原来会返回成功, 还留下孤儿修订记录;
		// 负数 id 也在这里拦下 (没加 binding min=0: swag 会把它写进文档, 多出 minimum: 0)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			ReturnError(c, g.ErrRequest, userErr("文章不存在或已被删除"))
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 每次保存留一份标题+正文快照, 误覆盖时能找回; 失败不影响保存本身
	if err := model.AddArticleRevision(db, &article, auth.ID); err != nil {
		slog.Warn("记录文章修订失败", "err", err, "article_id", article.ID)
	}

	ReturnSuccess(c, article)
}

// @Summary 软删除文章（批量）
// @Description 将文章移入或移出回收站
// @Tags Article
// @Accept json
// @Produce json
// @Param form body SoftDeleteReq true "软删除文章"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /article/soft-delete [put]
func (*Article) UpdateSoftDelete(c *gin.Context) {
	var req SoftDeleteReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	if tooManyBatchIds(c, len(req.Ids)) {
		return
	}

	rows, err := model.UpdateArticleSoftDelete(GetDB(c), req.Ids, req.IsDelete)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, rows)
}

// @Summary 物理删除文章（批量）
// @Description 根据 ID 数组物理删除文章, 同时删除文章标签关联与 Redis 中的浏览量/点赞记录
// @Tags Article
// @Accept json
// @Produce json
// @Param ids body []int true "文章 ID 数组"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /article [delete]
func (*Article) Delete(c *gin.Context) {
	var ids []int
	if err := c.ShouldBindJSON(&ids); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if tooManyBatchIds(c, len(ids)) {
		return
	}

	rows, commentIds, err := model.DeleteArticle(GetDB(c), ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 数据库里的文章没了, Redis 里的计数也要跟着清,
	// 否则新文章复用到同一个 id 时会直接继承旧文章的浏览量和点赞数
	cleanArticleCounters(GetRDB(c), ids)
	cleanCommentCounters(GetRDB(c), commentIds)
	// 备份表里也要删: Redis 被清空 / 换机 Redis 后 RestoreCounters 会把
	// 已删除 id 的计数补回来, id 被复用就继承了旧数据
	db := GetDB(c)
	deleteCounterSnapshots(db, g.ARTICLE_VIEW_COUNT, ids)
	deleteCounterSnapshots(db, g.ARTICLE_LIKE_COUNT, ids)
	deleteCounterSnapshots(db, g.COMMENT_LIKE_COUNT, commentIds)
	// 用户的点赞集合备份里也有这些 id, 同样不能留
	deleteCounterSnapshotSetMembers(db, g.ARTICLE_USER_LIKE_SET, ids)
	deleteCounterSnapshotSetMembers(db, g.COMMENT_USER_LIKE_SET, commentIds)

	ReturnSuccess(c, rows)
}

// 按 id 清理 counter_snapshot 里的备份行 (只针对 Hash / ZSet 这类按成员存的键)
func deleteCounterSnapshots(db *gorm.DB, key string, ids []int) {
	if len(ids) == 0 {
		return
	}
	members := make([]string, 0, len(ids))
	for _, id := range ids {
		members = append(members, strconv.Itoa(id))
	}
	if err := model.DeleteCounterSnapshots(db, key, members); err != nil {
		slog.Warn("清理计数备份失败", "key", key, "ids", ids, "err", err)
	}
}

// 按 id 清理 Set 类备份行 (点赞集合按用户存, key 是动态前缀)
func deleteCounterSnapshotSetMembers(db *gorm.DB, keyPrefix string, ids []int) {
	if len(ids) == 0 {
		return
	}
	members := make([]string, 0, len(ids))
	for _, id := range ids {
		members = append(members, strconv.Itoa(id))
	}
	if err := model.DeleteCounterSnapshotSetMembers(db, keyPrefix, members); err != nil {
		slog.Warn("清理集合备份失败", "prefix", keyPrefix, "ids", ids, "err", err)
	}
}

// 清理文章相关的 Redis 计数: 浏览量、点赞数、用户点赞记录、浏览去重 key
func cleanArticleCounters(rdb *redis.Client, ids []int) {
	if len(ids) == 0 {
		return
	}

	members := make([]any, 0, len(ids))
	fields := make([]string, 0, len(ids))
	for _, id := range ids {
		members = append(members, strconv.Itoa(id))
		fields = append(fields, strconv.Itoa(id))
	}

	if err := rdb.ZRem(rctx, g.ARTICLE_VIEW_COUNT, members...).Err(); err != nil {
		slog.Error("清理文章浏览量失败", "ids", ids, "err", err)
	}
	if err := rdb.HDel(rctx, g.ARTICLE_LIKE_COUNT, fields...).Err(); err != nil {
		slog.Error("清理文章点赞数失败", "ids", ids, "err", err)
	}

	// 用户点赞记录是按用户存的 Set, 只能扫出来把文章 id 从每个集合里移除。
	// 之前每个 key 一次 SRem 往返, 上千用户删一篇文章就是上千次 RTT
	if err := sremScan(rdb, g.ARTICLE_USER_LIKE_SET+"*", members); err != nil {
		slog.Error("清理用户点赞记录失败", "ids", ids, "err", err)
	}

	// 浏览去重 key 以前按文章 id 各扫一遍 keyspace, 批量删除时就是 N 遍;
	// 现在只扫一遍, 按 key 里的文章 id 过滤后批量删
	viewIDs := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		viewIDs[strconv.Itoa(id)] = struct{}{}
	}
	if err := delScannedKeys(rdb, g.ARTICLE_VIEW_VISITOR+"*", func(key string) bool {
		rest := strings.TrimPrefix(key, g.ARTICLE_VIEW_VISITOR)
		articleID, _, ok := strings.Cut(rest, ":")
		if !ok {
			return false
		}
		_, hit := viewIDs[articleID]
		return hit
	}); err != nil {
		slog.Error("清理文章浏览去重记录失败", "ids", ids, "err", err)
	}
}

// 清理评论相关的 Redis 计数: 点赞数、用户点赞记录
func cleanCommentCounters(rdb *redis.Client, ids []int) {
	if len(ids) == 0 {
		return
	}

	members := make([]any, 0, len(ids))
	fields := make([]string, 0, len(ids))
	for _, id := range ids {
		members = append(members, strconv.Itoa(id))
		fields = append(fields, strconv.Itoa(id))
	}

	if err := rdb.HDel(rctx, g.COMMENT_LIKE_COUNT, fields...).Err(); err != nil {
		slog.Error("清理评论点赞数失败", "ids", ids, "err", err)
	}
	if err := sremScan(rdb, g.COMMENT_USER_LIKE_SET+"*", members); err != nil {
		slog.Error("清理用户评论点赞记录失败", "ids", ids, "err", err)
	}
}

// sremScan 扫描 pattern 命中的所有 Set, 批量移除 members。
// 命令按 200 条一批走 Pipeline: 逐个 key 等待响应时, 用户多就是几百次 RTT
func sremScan(rdb *redis.Client, pattern string, members []any) error {
	pipe := rdb.Pipeline()
	pending := 0
	flush := func() {
		if pending == 0 {
			return
		}
		if _, err := pipe.Exec(rctx); err != nil {
			slog.Error("批量清理点赞记录失败", "err", err)
		}
		pipe = rdb.Pipeline()
		pending = 0
	}
	if err := scanKeys(rdb, pattern, func(key string) {
		pipe.SRem(rctx, key, members...)
		pending++
		if pending >= 200 {
			flush()
		}
	}); err != nil {
		return err
	}
	flush()
	return nil
}

// delScannedKeys 扫描 pattern, 对 match 返回 true 的 key 批量 DEL
func delScannedKeys(rdb *redis.Client, pattern string, match func(key string) bool) error {
	pipe := rdb.Pipeline()
	pending := 0
	flush := func() {
		if pending == 0 {
			return
		}
		if _, err := pipe.Exec(rctx); err != nil {
			slog.Error("批量删除 Redis key 失败", "err", err)
		}
		pipe = rdb.Pipeline()
		pending = 0
	}
	if err := scanKeys(rdb, pattern, func(key string) {
		if !match(key) {
			return
		}
		pipe.Del(rctx, key)
		pending++
		if pending >= 200 {
			flush()
		}
	}); err != nil {
		return err
	}
	flush()
	return nil
}

// 按 pattern 扫描 key 并逐个处理, 用 SCAN 而不是 KEYS, 避免阻塞 Redis
func scanKeys(rdb *redis.Client, pattern string, fn func(key string)) error {
	iter := rdb.Scan(rctx, 0, pattern, 100).Iterator()
	for iter.Next(rctx) {
		fn(iter.Val())
	}
	return iter.Err()
}

// @Summary 条件查询文章列表
// @Description 后台文章列表, 支持标题/分类/标签/类型/状态/创建日期/回收站过滤
// @Tags Article
// @Produce json
// @Param title query string false "标题关键字"
// @Param category_id query int false "分类 ID"
// @Param tag_id query int false "标签 ID"
// @Param type query int false "类型(1-原创 2-转载 3-翻译)"
// @Param status query int false "状态(1-公开 2-私密 3-草稿)"
// @Param is_delete query bool false "是否在回收站"
// @Param series query string false "专栏名称"
// @Param sort query string false "排序: created 最新创建, updated 最近更新, favorite 收藏最多, 不传为置顶优先"
// @Param date_from query string false "创建起始日期, 格式 2006-01-02, 含当天"
// @Param date_to query string false "创建截止日期, 格式 2006-01-02, 含当天"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[ArticleVO]]
// @Security ApiKeyAuth
// @Router /article/list [get]
func (*Article) GetList(c *gin.Context) {
	var query ArticleQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()
	if !checkFilterKeyword(c, query.Title) {
		return
	}

	dateFrom, dateTo, err := parseDateRange(query.DateFrom, query.DateTo)
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	db := GetDB(c)
	rdb := GetRDB(c)

	list, total, err := model.GetArticleList(db, query.Page, query.Size, query.Title, query.IsDelete, query.Status, query.Type, query.CategoryId, query.TagId, query.Series, query.Sort, dateFrom, dateTo)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ids := make([]int, 0, len(list))
	for _, article := range list {
		ids = append(ids, article.ID)
	}
	likeCountMap := hashCounts(rdb, g.ARTICLE_LIKE_COUNT, ids)
	viewCountMap := zsetCounts(rdb, g.ARTICLE_VIEW_COUNT, ids)
	// 收藏数在库里: 一次分组查询取回这一页, 不逐篇查
	favoriteCountMap, err := model.CountFavoritesByArticleIDs(db, ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	data := make([]ArticleVO, 0)
	for _, article := range list {
		// 列表页用不到正文, 编辑时会单独请求详情; 不清空的话每页要带上几十篇完整 Markdown
		article.Content = ""
		data = append(data, ArticleVO{
			Article:       article,
			LikeCount:     likeCountMap[article.ID],
			ViewCount:     viewCountMap[article.ID],
			FavoriteCount: favoriteCountMap[article.ID],
		})
	}

	ReturnSuccess(c, PageResult[ArticleVO]{
		Size:  query.Size,
		Page:  query.Page,
		Total: total,
		List:  data,
	})

}

// @Summary 文章专栏列表(后台筛选用)
// @Description 返回所有文章出现过的专栏名, 含草稿 / 私密
// @Tags Article
// @Produce json
// @Success 0 {object} Response[[]string]
// @Security ApiKeyAuth
// @Router /article/series/list [get]
func (*Article) GetSeriesList(c *gin.Context) {
	list, err := model.GetAllSeriesList(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}

// @Summary 获取文章详情
// @Description 根据 ID 获取文章详情, 包含分类和标签
// @Tags Article
// @Produce json
// @Param id path int true "文章 ID"
// @Success 0 {object} Response[model.Article]
// @Security ApiKeyAuth
// @Router /article/{id} [get]
func (*Article) GetDetail(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	article, err := model.GetArticle(GetDB(c), id)
	if err != nil {
		// 不存在是 404 语义, 不能报成「数据库错误」
		if errors.Is(err, gorm.ErrRecordNotFound) {
			ReturnError(c, g.ErrResourceNotExist, userErr("文章不存在或已被删除"))
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, article)
}

// @Summary 修改文章置顶
// @Description 修改文章置顶状态
// @Tags Article
// @Accept json
// @Produce json
// @Param form body UpdateArticleTopReq true "修改置顶"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /article/top [put]
func (*Article) UpdateTop(c *gin.Context) {
	var req UpdateArticleTopReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	err := model.UpdateArticleTop(GetDB(c), req.ID, req.IsTop)
	if err != nil {
		returnSaveError(c, err, "文章")
		return
	}

	ReturnSuccess(c, nil)
}

type BatchUpdateArticleStatusReq struct {
	Ids    []int `json:"ids" binding:"required"`
	Status int   `json:"status" binding:"required,min=2,max=3"` // 2-私密 3-草稿, 公开走编辑器
}

// @Summary 批量修改文章状态
// @Description 把选中的文章批量设为私密或草稿; 公开需要走编辑器, 以便校验正文
// @Tags Article
// @Accept json
// @Produce json
// @Param form body BatchUpdateArticleStatusReq true "批量修改状态"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /article/batch/status [put]
func (*Article) BatchUpdateStatus(c *gin.Context) {
	var req BatchUpdateArticleStatusReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if len(req.Ids) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要修改的文章"))
		return
	}
	if tooManyBatchIds(c, len(req.Ids)) {
		return
	}

	rows, err := model.UpdateArticleStatus(GetDB(c), req.Ids, req.Status)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, rows)
}

type PublishArticlesNowReq struct {
	Ids []int `json:"ids" binding:"required"`
}

// PublishArticlesNowVO 实际发布了几篇、跳过了几篇 (不是定时 / 已删除 / 空正文)
type PublishArticlesNowVO struct {
	Published int64 `json:"published"`
	Skipped   int64 `json:"skipped"`
}

// @Summary 立即发布定时文章
// @Description 把选中的定时文章立刻转成公开, 不等预约时间; 非定时 / 已删除 / 空正文的会跳过
// @Tags Article
// @Accept json
// @Produce json
// @Param form body PublishArticlesNowReq true "要发布的作品 id"
// @Success 0 {object} Response[PublishArticlesNowVO]
// @Security ApiKeyAuth
// @Router /article/publish-now [put]
func (*Article) PublishNow(c *gin.Context) {
	var req PublishArticlesNowReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if len(req.Ids) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要发布的文章"))
		return
	}
	if tooManyBatchIds(c, len(req.Ids)) {
		return
	}

	rows, err := model.PublishArticlesNow(GetDB(c), req.Ids, time.Now())
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, PublishArticlesNowVO{
		Published: rows,
		Skipped:   int64(len(req.Ids)) - rows,
	})
}

type BatchUpdateArticleCategoryReq struct {
	Ids        []int `json:"ids" binding:"required"`
	CategoryId int   `json:"category_id" binding:"min=0"` // 0 表示移到未分类
}

// @Summary 批量修改文章分类
// @Description 把选中的文章移到指定分类; category_id 传 0 表示未分类
// @Tags Article
// @Accept json
// @Produce json
// @Param form body BatchUpdateArticleCategoryReq true "批量修改分类"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /article/batch/category [put]
func (*Article) BatchUpdateCategory(c *gin.Context) {
	var req BatchUpdateArticleCategoryReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if len(req.Ids) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要修改的文章"))
		return
	}
	if tooManyBatchIds(c, len(req.Ids)) {
		return
	}
	// 分类被删 / 编号写错时直接报错, 不能把一批文章挂到一个不存在的分类上
	if req.CategoryId > 0 {
		if _, err := model.GetCategoryById(GetDB(c), req.CategoryId); err != nil {
			ReturnError(c, g.ErrRequest, userErr("分类不存在"))
			return
		}
	}

	rows, err := model.UpdateArticleCategory(GetDB(c), req.Ids, req.CategoryId)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, rows)
}

type BatchUpdateArticleSeriesReq struct {
	Ids    []int  `json:"ids" binding:"required"`
	Series string `json:"series"` // 空串表示移出专栏
}

// @Summary 批量修改文章专栏
// @Description 把选中的文章归到同一个专栏; series 传空串表示移出专栏
// @Tags Article
// @Accept json
// @Produce json
// @Param form body BatchUpdateArticleSeriesReq true "批量修改专栏"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /article/batch/series [put]
func (*Article) BatchUpdateSeries(c *gin.Context) {
	var req BatchUpdateArticleSeriesReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if len(req.Ids) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要修改的文章"))
		return
	}
	if tooManyBatchIds(c, len(req.Ids)) {
		return
	}
	articleIds := positiveUniqueIds(req.Ids)
	if len(articleIds) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要修改的文章"))
		return
	}
	series := strings.TrimSpace(req.Series)
	// 和 articles.series 的 varchar(50) 对齐: 超长时 MySQL 严格模式会让整批更新失败
	if len([]rune(series)) > 50 {
		ReturnError(c, g.ErrRequest, userErr("专栏名称最多 50 个字"))
		return
	}

	rows, err := model.UpdateArticleSeries(GetDB(c), articleIds, series)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, rows)
}

type BatchUpdateArticleTagsReq struct {
	Ids    []int  `json:"ids"`
	TagIds []int  `json:"tag_ids"`
	Mode   string `json:"mode"` // add | remove
}

// 去掉非法 / 重复的 id: 批量关联按 (文章, 标签) 组合插入, 重复项只会白占参数
func positiveUniqueIds(ids []int) []int {
	seen := make(map[int]bool, len(ids))
	out := make([]int, 0, len(ids))
	for _, id := range ids {
		if id > 0 && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// @Summary 批量修改文章标签
// @Description mode=add 给选中文章加标签 (已有关联不重复), mode=remove 移除这些标签; 标签不存在时 add 直接报错
// @Tags Article
// @Accept json
// @Produce json
// @Param form body BatchUpdateArticleTagsReq true "批量标签"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /article/batch/tags [put]
func (*Article) BatchUpdateTags(c *gin.Context) {
	var req BatchUpdateArticleTagsReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if len(req.Ids) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要修改的文章"))
		return
	}
	if tooManyBatchIds(c, len(req.Ids)) {
		return
	}
	articleIds := positiveUniqueIds(req.Ids)
	tagIds := positiveUniqueIds(req.TagIds)
	if len(articleIds) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要修改的文章"))
		return
	}
	if len(tagIds) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择标签"))
		return
	}
	if len(tagIds) > 100 {
		ReturnError(c, g.ErrRequest, userErr("一次最多选择 100 个标签"))
		return
	}

	switch req.Mode {
	case "add":
		// 文章或标签被删 / 编号写错时报错: 否则会往关联表里写一批找不到文章的行
		articleCount, err := model.CountArticlesByIDs(GetDB(c), articleIds)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		if articleCount != int64(len(articleIds)) {
			ReturnError(c, g.ErrRequest, userErr("文章不存在"))
			return
		}
		// 标签被删 / 编号写错时报错, 不能把一批文章挂到一个不存在的标签上
		count, err := model.CountTagsByIDs(GetDB(c), tagIds)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		if count != int64(len(tagIds)) {
			ReturnError(c, g.ErrRequest, userErr("标签不存在"))
			return
		}
		if err := model.BatchAddArticleTags(GetDB(c), articleIds, tagIds); err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		ReturnSuccess(c, nil)
	case "remove":
		rows, err := model.BatchRemoveArticleTags(GetDB(c), articleIds, tagIds)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		ReturnSuccess(c, rows)
	default:
		ReturnError(c, g.ErrRequest, userErr("操作类型不合法"))
	}
}

type revisionQuery struct {
	ArticleId int `form:"article_id"`
}

type restoreRevisionReq struct {
	Id int `json:"id" binding:"required"`
}

// @Summary 文章修订列表
// @Description 按文章 ID 查最近的保存快照, 不含正文
// @Tags Article
// @Produce json
// @Param article_id query int true "文章 ID"
// @Success 0 {object} Response[[]model.ArticleRevisionVO]
// @Security ApiKeyAuth
// @Router /article/revision/list [get]
func (*Article) GetRevisions(c *gin.Context) {
	var query revisionQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if query.ArticleId <= 0 {
		ReturnError(c, g.ErrRequest, userErr("缺少文章 ID"))
		return
	}

	list, err := model.GetArticleRevisions(GetDB(c), query.ArticleId)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}

// @Summary 文章修订详情
// @Description 取某个版本的标题与正文, 用于预览
// @Tags Article
// @Produce json
// @Param id path int true "修订 ID"
// @Success 0 {object} Response[model.ArticleRevisionDetail]
// @Security ApiKeyAuth
// @Router /article/revision/{id} [get]
func (*Article) GetRevision(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	revision, err := model.GetArticleRevisionById(GetDB(c), id)
	if err != nil {
		// 版本可能已经被清理(只留最近 10 个)
		ReturnError(c, g.ErrRequest, userErr("版本不存在，可能已经被清理"))
		return
	}
	ReturnSuccess(c, model.ArticleRevisionDetail{
		ArticleRevision: *revision,
		Content:         revision.Content,
	})
}

// @Summary 恢复到指定修订
// @Description 把文章标题与正文恢复成该版本; 当前内容会作为新版本留在历史里
// @Tags Article
// @Accept json
// @Produce json
// @Param form body restoreRevisionReq true "修订 ID"
// @Success 0 {object} Response[model.ArticleRevision]
// @Security ApiKeyAuth
// @Router /article/revision/restore [post]
func (*Article) RestoreRevision(c *gin.Context) {
	var req restoreRevisionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	db := GetDB(c)
	revision, err := model.GetArticleRevisionById(db, req.Id)
	if err != nil {
		ReturnError(c, g.ErrRequest, userErr("版本不存在，可能已经被清理"))
		return
	}

	if err := model.RestoreArticleRevision(db, revision, auth.ID); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			ReturnError(c, g.ErrRequest, userErr("文章不存在或已被删除"))
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, revision)
}

// @Summary 批量导出文章
// @Description 按 id 导出选中文章为 zip, 每个文件是 Markdown 正文; 一次最多 500 篇
// @Tags Article
// @Accept json
// @Produce application/zip
// @Param data body []int true "文章 id 列表"
// @Success 200 {file} file "articles.zip"
// @Security ApiKeyAuth
// @Router /article/export [post]
func (*Article) Export(c *gin.Context) {
	var ids []int
	if err := c.ShouldBindJSON(&ids); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if len(ids) == 0 {
		ReturnError(c, g.ErrRequest, userErr("没有选择文章"))
		return
	}
	if len(ids) > maxExportCount {
		ReturnError(c, g.ErrRequest, userErr(fmt.Sprintf("一次最多导出 %d 篇文章", maxExportCount)))
		return
	}

	articles, err := model.GetArticlesForExport(GetDB(c), ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if len(articles) == 0 {
		ReturnError(c, g.ErrRequest, userErr("没有找到可导出的文章"))
		return
	}

	// 先在内存里拼好 zip 再写响应: 流式写到一半失败时响应头已经发出去,
	// 改不成 JSON 错误, 客户端会拿到一个缺文章的 zip 还提示导出成功
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, article := range articles {
		file, err := zw.Create(exportFileName(article.Title, article.ID))
		if err != nil {
			slog.Error("导出文章创建 zip 条目失败", "article_id", article.ID, "err", err)
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		if _, err := io.WriteString(file, article.Content); err != nil {
			slog.Error("导出文章写入 zip 失败", "article_id", article.ID, "err", err)
			ReturnError(c, g.ErrDbOp, err)
			return
		}
	}
	if err := zw.Close(); err != nil {
		slog.Error("导出文章关闭 zip 失败", "err", err)
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	c.Header("Content-Disposition",
		fmt.Sprintf(`attachment; filename="articles-%s.zip"`, time.Now().Format("20060102-150405")))
	// 选中的 id 里可能有的文章已经被删了: 告诉前端实际导出多少篇, 成功提示别按选中数算
	c.Header("X-Exported-Count", strconv.Itoa(len(articles)))
	c.Data(http.StatusOK, "application/zip", buf.Bytes())
}

// exportFileName 用标题做文件名: 路径分隔符和 Windows 不允许的字符替换掉,
// 再拼上 id 保证同名文章不会互相覆盖。
func exportFileName(title string, id int) string {
	name := strings.TrimSpace(title)
	name = strings.Map(func(r rune) rune {
		switch r {
		case '/', '\\', ':', '*', '?', '"', '<', '>', '|', '\n', '\r', '\t':
			return '-'
		default:
			return r
		}
	}, name)
	if name == "" {
		name = "article"
	}
	if runes := []rune(name); len(runes) > 60 {
		name = string(runes[:60])
	}
	return fmt.Sprintf("%s-%d.md", name, id)
}

// @Summary 导入文章
// @Description 上传 Markdown 文件导入单篇文章 (文件名去掉扩展名作为标题, 不超过 5MB); 或上传 WordPress 导出文件 (.xml, WXR 1.1/1.2, 不超过 20MB) 批量导入文章。两种方式导入后都是草稿, 需要到后台检查后发布
// @Tags Article
// @Accept multipart/form-data
// @Produce json
// @Param file formData file true "Markdown 文件或 WordPress 导出的 XML"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /article/import [post]
func (*Article) Import(c *gin.Context) {
	db := GetDB(c)
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	_, fileHeader, err := c.Request.FormFile("file")
	if err != nil {
		ReturnError(c, g.ErrFileReceive, err)
		return
	}

	// 后缀与大小都要校验: 以前这里什么都不查, 任意文件都会被整个读进内存当正文
	ext := strings.ToLower(path.Ext(fileHeader.Filename))
	if !allowedImportExt[ext] {
		ReturnError(c, g.ErrImportType, nil)
		return
	}
	limit := int64(maxImportSize)
	if ext == ".xml" {
		limit = maxWordPressSize
	}
	if fileHeader.Size > limit {
		ReturnError(c, g.ErrFileSize, nil)
		return
	}

	// 用 TrimSuffix 去扩展名: 以前是 fileName[:len(fileName)-3], 文件名短于 3 字节会 panic,
	// 而且它假设扩展名恰好 3 个字符, .markdown 会被砍掉一截
	title := strings.TrimSuffix(fileHeader.Filename, path.Ext(fileHeader.Filename))
	if title == "" {
		ReturnError(c, g.ErrRequest, nil)
		return
	}

	content, err := readFromFileHeader(fileHeader)
	if err != nil {
		ReturnError(c, g.ErrFileReceive, err)
		return
	}

	// WordPress 导出文件里是多篇文章, 走单独的解析器
	if ext == ".xml" {
		defaultImg := model.GetConfig(db, g.CONFIG_ARTICLE_COVER)
		result, err := model.ImportWordPress(db, auth.ID, strings.NewReader(content), defaultImg)
		if err != nil {
			ReturnError(c, g.ErrWXRParse, err)
			return
		}
		ReturnSuccess(c, result)
		return
	}

	defaultImg := model.GetConfig(db, g.CONFIG_ARTICLE_COVER)
	// 用 UserInfoId 而不是 auth.ID: Article.UserId 指向 user_info, 与新建文章的逻辑保持一致
	article, err := model.ImportArticle(db, auth.ID, title, content, defaultImg)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, article)
}

func readFromFileHeader(file *multipart.FileHeader) (string, error) {
	open, err := file.Open()
	if err != nil {
		slog.Error("文件读取, 目标地址错误", "err", err)
		return "", err
	}
	defer open.Close()
	all, err := io.ReadAll(open)
	if err != nil {
		slog.Error("文件读取失败", "err", err)
		return "", err
	}
	return string(all), nil
}
