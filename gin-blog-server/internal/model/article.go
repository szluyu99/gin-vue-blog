package model

import (
	"errors"
	"strings"
	"time"

	"gin-blog/internal/utils"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	STATUS_PUBLIC    = iota + 1 // 公开
	STATUS_SECRET               // 私密
	STATUS_DRAFT                // 草稿
	STATUS_SCHEDULED            // 定时发布: 到 publish_at 后由后台任务转成公开
)

const (
	TYPE_ORIGINAL  = iota + 1 // 原创
	TYPE_REPRINT              // 转载
	TYPE_TRANSLATE            // 翻译
)

// article.title 的列宽; 导入时文件名当标题, 需要按它截断
const articleTitleLen = 100

// belongTo: 一个文章 属于 一个分类
// belongTo: 一个文章 属于 一个用户
// many2many: 一个文章 可以拥有 多个标签, 多个文章 可以使用 一个标签
type Article struct {
	Model

	Title   string `gorm:"type:varchar(100);not null" json:"title"`
	Desc    string `json:"desc"`
	Content string `json:"content"`
	// 阅读时长(分钟): 列表接口按完整正文算好再截断摘要, 只在响应里用
	ReadingMinutes int    `gorm:"-" json:"reading_minutes,omitempty"`
	Img            string `json:"img"`
	Type           int    `gorm:"type:tinyint;comment:类型(1-原创 2-转载 3-翻译)" json:"type"`                                          // 1-原创 2-转载 3-翻译
	Status         int    `gorm:"type:tinyint;index:idx_article_list,priority:2;comment:状态(1-公开 2-私密 3-草稿 4-定时)" json:"status"` // 1-公开 2-私密 3-草稿 4-定时
	IsTop          bool   `json:"is_top"`
	IsDelete       bool   `gorm:"index:idx_article_list,priority:1" json:"is_delete"`
	OriginalUrl    string `json:"original_url"`
	// 定时发布时间: 只有 status=4 时有值, 到点后任务转公开时用它覆盖 created_at
	PublishAt *time.Time `gorm:"type:datetime;comment:定时发布时间" json:"publish_at"`

	// 专栏: 同名文章归为一组, 按 series_order 升序串成系列; 留空表示不属于专栏
	Series      string `gorm:"type:varchar(50);index:idx_article_series;comment:专栏名称" json:"series"`
	SeriesOrder int    `json:"series_order"`

	CategoryId int `gorm:"index:idx_article_category" json:"category_id"`
	UserId     int `gorm:"index:idx_article_user" json:"-"` // user_auth_id

	Tags     []*Tag    `gorm:"many2many:article_tag;joinForeignKey:article_id" json:"tags"`
	Category *Category `gorm:"foreignkey:CategoryId" json:"category"`
	User     *UserAuth `gorm:"foreignkey:UserId" json:"user"`
}

type ArticleTag struct {
	// gorm 依据 many2many 自建这张表, 主键是 (tag_id, article_id), 只能加速按 tag_id 查。
	// 文章详情取标签、相关推荐、删文章都是按 article_id 查, 单独再建一个索引,
	// 不然每次都要扫整张关联表 (gvb.sql 导入的 MySQL 表也没有这个索引, 迁移时补上)
	TagId     int `gorm:"primaryKey"`
	ArticleId int `gorm:"primaryKey;index:idx_article_tag_article"`
}

type BlogArticleVO struct {
	Article

	CommentCount  int64 `json:"comment_count"`           // 评论数量
	IsFavorite    bool  `gorm:"-" json:"is_favorite"`    // 当前登录用户是否已收藏
	FavoriteCount int64 `gorm:"-" json:"favorite_count"` // 被收藏次数
	LikeCount     int64 `json:"like_count"`              // 点赞数量
	ViewCount     int64 `json:"view_count"`              // 访问数量

	LastArticle       ArticlePaginationVO   `gorm:"-" json:"last_article"`       // 上一篇
	NextArticle       ArticlePaginationVO   `gorm:"-" json:"next_article"`       // 下一篇
	RecommendArticles []RecommendArticleVO  `gorm:"-" json:"recommend_articles"` // 推荐文章
	NewestArticles    []RecommendArticleVO  `gorm:"-" json:"newest_articles"`    // 最新文章
	SeriesArticles    []ArticlePaginationVO `gorm:"-" json:"series_articles"`    // 同专栏文章
}

type ArticlePaginationVO struct {
	ID    int    `json:"id"`
	Img   string `json:"img"`
	Title string `json:"title"`
}

type RecommendArticleVO struct {
	ID        int       `json:"id"`
	Img       string    `json:"img"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"created_at"`
}

// 文章的详细信息
func GetArticle(db *gorm.DB, id int) (data *Article, err error) {
	// id=0 时 GORM 会省掉结构体主键条件, 直接返回第一篇文章
	if id <= 0 {
		return nil, gorm.ErrRecordNotFound
	}
	result := db.Preload("Category").Preload("Tags").
		Where(Article{Model: Model{ID: id}}).
		First(&data)
	return data, result.Error
}

// GetSeriesArticles 取同一专栏的公开文章, 按专栏序号升序; 序号相同按发布时间
func GetSeriesArticles(db *gorm.DB, series string) (list []ArticlePaginationVO, err error) {
	list = make([]ArticlePaginationVO, 0)
	if strings.TrimSpace(series) == "" {
		return list, nil
	}
	err = db.Model(&Article{}).
		Select("id", "img", "title").
		Where("series = ? AND is_delete = 0 AND status = ?", series, STATUS_PUBLIC).
		Order("series_order ASC, created_at ASC, id ASC").
		Find(&list).Error
	return list, err
}

// 专栏入口: 列表页展示专栏名 / 文章数 / 封面
type SeriesSummaryVO struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
	Cover string `json:"cover"`
}

// 专栏详情页: 按阅读顺序列出同专栏的公开文章
type SeriesPageVO struct {
	Name     string            `json:"name"`
	Articles []SeriesArticleVO `json:"articles"`
}

type SeriesArticleVO struct {
	ID          int       `json:"id"`
	Img         string    `json:"img"`
	Title       string    `json:"title"`
	Desc        string    `json:"desc"`
	CreatedAt   time.Time `json:"created_at"`
	SeriesOrder int       `json:"series_order"`
}

// GetSeriesList 取所有有公开文章的专栏, 最近有更新的排在前面
func GetSeriesList(db *gorm.DB) (list []SeriesSummaryVO, err error) {
	list = make([]SeriesSummaryVO, 0)
	err = db.Model(&Article{}).
		Select("series AS name", "COUNT(*) AS count", "MAX(img) AS cover").
		Where("series <> '' AND is_delete = 0 AND status = ?", STATUS_PUBLIC).
		Group("series").
		// 最近有更新的专栏排在前面: 读者更关心作者正在写哪个系列
		Order("MAX(created_at) DESC, series ASC").
		Find(&list).Error
	return list, err
}

// GetAllSeriesList 后台文章筛选用: 所有文章出现过的专栏名, 含草稿 / 私密
func GetAllSeriesList(db *gorm.DB) (list []string, err error) {
	list = make([]string, 0)
	err = db.Model(&Article{}).
		Where("series <> ''").
		Distinct("series").
		Order("series ASC").
		Pluck("series", &list).Error
	return list, err
}

// GetSeriesPage 取某个专栏下已发布的文章, 空专栏返回空列表而不是错误
func GetSeriesPage(db *gorm.DB, name string) (vo SeriesPageVO, err error) {
	vo = SeriesPageVO{Name: strings.TrimSpace(name), Articles: make([]SeriesArticleVO, 0)}
	if vo.Name == "" {
		return vo, nil
	}
	err = db.Model(&Article{}).
		Select("id", "img", "title", "desc", "created_at", "series_order").
		Where("series = ? AND is_delete = 0 AND status = ?", vo.Name, STATUS_PUBLIC).
		Order("series_order ASC, created_at ASC, id ASC").
		Find(&vo.Articles).Error
	return vo, err
}

// GetArticlesForExport 按 id 取文章正文, 供后台批量导出; 回收站里的也允许导出
func GetArticlesForExport(db *gorm.DB, ids []int) (list []Article, err error) {
	list = make([]Article, 0, len(ids))
	if len(ids) == 0 {
		return list, nil
	}
	result := db.Select("id", "title", "content").Where("id IN ?", ids).Find(&list)
	return list, result.Error
}

// 获取第一个可获得的文章 （不在回收站并且状态为公开）
func GetBlogArticle(db *gorm.DB, id int) (data *Article, err error) {
	if id <= 0 {
		return nil, gorm.ErrRecordNotFound
	}
	result := db.Preload("Category").Preload("Tags").
		Where(Article{Model: Model{ID: id}}).
		Where("is_delete = 0 AND status = 1"). // *
		First(&data)
	return data, result.Error
}

// 前台文章列表（不在回收站并且状态为公开）
func GetBlogArticleList(db *gorm.DB, page, size, categoryId, tagId int) (data []Article, total int64, err error) {
	db = db.Model(Article{})
	db = db.Where("is_delete = 0 AND status = 1") // *

	if categoryId != 0 {
		db = db.Where("category_id = ?", categoryId)
	}
	if tagId != 0 {
		db = db.Where("id IN (SELECT article_id FROM article_tag WHERE tag_id = ?)", tagId)
	}

	db = db.Count(&total)
	// 置顶优先, 其余按发布时间倒序: 原来按 id 排, WordPress 导入会保留原发布时间,
	// 但导入的历史文章 id 更大, 首页上反而排在近期新写的文章前面
	result := db.Preload("Tags").Preload("Category").
		Order("is_top DESC, created_at DESC, id DESC").
		Scopes(Paginate(page, size)).
		Find(&data)

	return data, total, result.Error
}

// 随机取一篇公开文章的 id, 首页「随便逛逛」用。
// 只返回 id: 前台拿到后直接走正常详情页, 不做第二套展示逻辑。
func GetRandomPublicArticleID(db *gorm.DB) (int, error) {
	// 两个库的随机函数名不同; 这里只有固定字符串, 没有拼接用户输入
	order := "RANDOM()"
	if db.Dialector.Name() == "mysql" {
		order = "RAND()"
	}
	var id int
	if err := db.Model(&Article{}).
		Select("id").
		Where("is_delete = 0 AND status = ?", STATUS_PUBLIC).
		Order(order).
		Limit(1).
		Scan(&id).Error; err != nil {
		return 0, err
	}
	if id == 0 {
		return 0, gorm.ErrRecordNotFound
	}
	return id, nil
}

// 前台归档列表: 按发布时间倒序
//
// 不复用 GetBlogArticleList: 它按 "is_top DESC, id DESC" 排,
// 用在归档上会把置顶文章顶到时间轴最前面, 其余文章也是按 id 而不是发布时间排 ——
// 后补旧文或导入历史文章后, id 顺序和时间顺序就不一致了。
// created_at 相同时再按 id 兜底, 保证分页边界稳定。
func GetBlogArticleArchiveList(db *gorm.DB, page, size int) (data []Article, total int64, err error) {
	data = make([]Article, 0)
	db = db.Model(Article{}).Where("is_delete = 0 AND status = 1")

	db = db.Count(&total)
	result := db.Select("id", "title", "created_at").
		Order("created_at DESC, id DESC").
		Scopes(Paginate(page, size)).
		Find(&data)

	return data, total, result.Error
}

// 归档年份: 每个年份的公开文章数, 最近的年份在前; 归档页据此提供按年跳转
type ArchiveYearCount struct {
	Year  string `gorm:"column:year"`
	Count int64  `gorm:"column:count"`
}

func GetArchiveYearCounts(db *gorm.DB) (list []ArchiveYearCount, err error) {
	// 取年份的写法两边不一样; 只影响显示用的聚合, 不拼任何用户输入。
	// SQLite 里带时区偏移的时间按 UTC 解释, 要转成本地才和 MySQL 存的墙上时间一致;
	// 否则东八区凌晨发布的文章会被算到上一年, 年份入口的篇数和页码就错了。
	yearExpr := "strftime('%Y', created_at, 'localtime')"
	if db.Dialector.Name() == "mysql" {
		yearExpr = "DATE_FORMAT(created_at, '%Y')"
	}
	err = db.Model(&Article{}).
		Select(yearExpr+" AS year, COUNT(*) AS count").
		Where("is_delete = 0 AND status = ?", STATUS_PUBLIC).
		Group("year").
		Order("year DESC").
		Scan(&list).Error
	return list, err
}

/*
归档页第一组 / 最后一组是否和相邻页属于同一个月

前端只能看到当前这一页: 直接打开第 N 页(书签、分享、从详情页后退)时,
第一个月份分组可能其实是上一页同一个月剩下的, 但前端无从判断。放在库侧
查一条存在性最准, 也不用前端先顺序翻过前一页。

列表按 created_at DESC, id DESC 排: 第一个月「续」说明同月还有更新的文章
在这一页之前; 最后一个月「续」说明同月还有更旧的文章在这一页之后。
*/
func GetArchiveMonthContinuation(db *gorm.DB, first, last Article) (firstContinued, lastContinued bool, err error) {
	if first.ID == 0 {
		return false, false, nil
	}

	if firstContinued, err = archiveHasNeighborInMonth(db, first, true); err != nil {
		return false, false, err
	}
	lastContinued, err = archiveHasNeighborInMonth(db, last, false)
	return firstContinued, lastContinued, err
}

// archiveHasNeighborInMonth 同一月份里是否还有排在 at 前(newer=true)或
// 后(newer=false)的文章; 时间相同按 id 兜底, 和列表的排序一致
func archiveHasNeighborInMonth(db *gorm.DB, at Article, newer bool) (bool, error) {
	start := time.Date(at.CreatedAt.Year(), at.CreatedAt.Month(), 1, 0, 0, 0, 0, at.CreatedAt.Location())
	end := start.AddDate(0, 1, 0)

	cond := "created_at < ? OR (created_at = ? AND id < ?)"
	if newer {
		cond = "created_at > ? OR (created_at = ? AND id > ?)"
	}

	var ids []int
	err := db.Model(&Article{}).
		Where("is_delete = 0 AND status = ?", STATUS_PUBLIC).
		Where("created_at >= ? AND created_at < ?", start, end).
		Where("("+cond+")", at.CreatedAt, at.CreatedAt, at.ID).
		Limit(1).
		Pluck("id", &ids).Error
	if err != nil {
		return false, err
	}
	return len(ids) > 0, nil
}

// 后台列表排序: 只接受白名单值, 非法值回落默认; 置顶文章始终在前面
func articleListOrder(sort string) string {
	switch sort {
	case "created":
		return "is_top DESC, article.created_at DESC, article.id DESC"
	case "updated":
		return "is_top DESC, article.updated_at DESC, article.id DESC"
	case "publish":
		// 定时发布页签用: 最近要上线的排最前, 置顶不参与 (这一页看的是排期)
		return "article.publish_at ASC, article.id ASC"
	case "favorite":
		// 收藏数来自 GetArticleList 里 LEFT JOIN 出来的汇总列, 没有收藏的按 0 算
		return "is_top DESC, COALESCE(fav.favorite_count, 0) DESC, article.id DESC"
	default:
		return "is_top DESC, article.id DESC"
	}
}

func GetArticleList(db *gorm.DB, page, size int, title string, isDelete *bool, status, typ, categoryId, tagId int, series, sort string, dateFrom, dateTo time.Time) (list []Article, total int64, err error) {
	// 零行时 gorm 会把 list 留成 nil, 调用方容易把"查不到"误判成出错, 这里统一给空切片
	list = make([]Article, 0)
	db = db.Model(Article{})

	if title != "" {
		db = db.Where("title LIKE ? ESCAPE '!'", containsLike(title))
	}
	if series != "" {
		db = db.Where("series = ?", series)
	}
	// 和前台搜索同一个口径: 按创建时间过滤, dateTo 是调用方算好的次日零点
	if !dateFrom.IsZero() {
		db = db.Where("created_at >= ?", dateFrom)
	}
	if !dateTo.IsZero() {
		db = db.Where("created_at < ?", dateTo)
	}
	if isDelete != nil {
		db = db.Where("is_delete", isDelete)
	}
	if status != 0 {
		db = db.Where("status", status)
	}
	if categoryId != 0 {
		db = db.Where("category_id", categoryId)
	}
	if typ != 0 {
		db = db.Where("type", typ)
	}

	db = db.Preload("Category").Preload("Tags").
		// 列表页只需要元信息, 正文单独在编辑页取: 不带 content 列,
		// 免得多篇完整 Markdown 在库里读出来再丢掉
		Omit("content")
	// 只有按标签过滤时才需要关联 article_tag; 平时白连一张表再 GROUP BY 去重,
	// 列表和 Count 都白做一遍
	if tagId != 0 {
		db = db.Joins("LEFT JOIN article_tag ON article_tag.article_id = article.id").
			Where("tag_id = ?", tagId).
			Group("id") // 一篇文章挂多个标签会查出多行
	}
	// 按收藏量排序: 先把收藏数按文章汇总成 1:1 的临时表再 LEFT JOIN,
	// 不直接 JOIN article_favorite (一篇文章被多人收藏会变成多行, 影响分页和 Count)
	if sort == "favorite" {
		db = db.Joins("LEFT JOIN (SELECT article_id, COUNT(*) AS favorite_count FROM article_favorite GROUP BY article_id) AS fav ON fav.article_id = article.id")
	}

	result := db.Count(&total).
		Scopes(Paginate(page, size)).
		Order(articleListOrder(sort)).
		Find(&list)
	return list, total, result.Error
}

// 我赞过的文章: id 来自 Redis 里的点赞集合。
// 只返回公开且未删除的, 作者转私密 / 删掉之后点赞关系保留, 以后恢复公开还能看到。
// 集合本身没有时间信息, 不假装按点赞时间排, 按发布时间倒序 (稳定, 翻页不会跳)。
func GetLikedArticleList(db *gorm.DB, ids []int, pageNum, pageSize int) (list []Article, total int64, err error) {
	// 零行时 gorm 会把 list 留成 nil, 调用方容易把"查不到"误判成出错, 这里统一给空切片
	list = make([]Article, 0)
	if len(ids) == 0 {
		return list, 0, nil
	}

	base := db.Model(Article{}).
		Where("id IN ?", ids).
		Where("status = ? AND is_delete = ?", STATUS_PUBLIC, false)

	if err = base.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	pageNum = NormalizePage(pageNum)
	pageSize = NormalizeSize(pageSize)
	err = base.Preload("Category").
		// 列表只需要元信息, 不带正文
		Omit("content").
		Order("created_at DESC, id DESC").
		Offset(PageOffset(pageNum, pageSize)).
		Limit(pageSize).
		Find(&list).Error
	return list, total, err
}

// 查询 n 篇推荐文章: 先按共有标签排, 不够时用同分类的最新公开文章补足,
// 没有标签的文章也不会一篇推荐都没有
func GetRecommendList(db *gorm.DB, id, categoryId, n int) (list []RecommendArticleVO, err error) {
	// sub1: 查出标签id列表
	// SELECT tag_id FROM `article_tag` WHERE `article_id` = ?
	sub1 := db.Table("article_tag").
		Select("tag_id").
		Where("article_id", id)
	// sub2: 查出这些标签对应的文章, 以及和当前文章共有几个标签 (不包含当前文章)
	// SELECT t.article_id, COUNT(*) AS shared FROM (sub1) t1
	// JOIN article_tag t ON t.tag_id = t1.tag_id
	// WHERE t.article_id != ? GROUP BY t.article_id
	sub2 := db.Table("(?) t1", sub1).
		Select("t.article_id, COUNT(*) AS shared").
		Joins("JOIN article_tag t ON t.tag_id = t1.tag_id").
		Where("t.article_id != ?", id).
		Group("t.article_id")
	// 根据 文章id列表 查出文章信息 (前 n 个)
	// status = 1: 推荐文章会露出标题和封面, 草稿/私密文章不能出现在这里
	// 共有标签越多越相关排在前面, 一样多时新文章优先
	// (原来按 is_top 升序排, 置顶文章反而垫底, 和相关度也无关)
	// 「新」按发布时间算, 不用 id: WordPress 导入的旧文 id 大但时间早,
	// 和前台列表、归档、上下篇保持同一个口径
	result := db.Table("(?) t2", sub2).
		Select("a.id, a.title, a.img, a.created_at").
		Joins("JOIN article a ON t2.article_id = a.id").
		Where("a.is_delete = 0 AND a.status = 1").
		Order("t2.shared DESC, a.created_at DESC, a.id DESC").
		Limit(n).
		Find(&list)
	if result.Error != nil {
		return list, result.Error
	}
	return fillRecommendFromCategory(db, id, categoryId, n, list)
}

// 标签命中的不够 n 篇时, 用同分类的最新公开文章补足; 已推荐的和当前文章不重复
func fillRecommendFromCategory(db *gorm.DB, id, categoryId, n int, list []RecommendArticleVO) ([]RecommendArticleVO, error) {
	if len(list) >= n || categoryId == 0 {
		return list, nil
	}
	exclude := make([]int, 0, len(list)+1)
	exclude = append(exclude, id)
	for _, item := range list {
		exclude = append(exclude, item.ID)
	}
	extra := make([]RecommendArticleVO, 0, n-len(list))
	err := db.Model(&Article{}).
		Select("id", "title", "img", "created_at").
		Where("is_delete = 0 AND status = ? AND category_id = ? AND id NOT IN ?", STATUS_PUBLIC, categoryId, exclude).
		Order("created_at DESC, id DESC").
		Limit(n - len(list)).
		Find(&extra).Error
	if err != nil {
		return list, err
	}
	return append(list, extra...), nil
}

// 上一篇 / 下一篇按发布时间 (created_at, id) 相邻, 和前台列表、归档的顺序一致。
// 原来按 id 相邻: WordPress 导入的旧文 id 大但时间早, 上下篇会在几年间来回跳。
// 只在公开且未删除的文章里找, 草稿 / 私密的不会露出标题和封面。
func adjacentArticle(db *gorm.DB, id int, older bool) (val ArticlePaginationVO, err error) {
	var cur Article
	if err = db.Select("id", "created_at").Take(&cur, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return val, nil
		}
		return val, err
	}
	q := db.Model(&Article{}).Select("id, title, img").Where("is_delete = 0 AND status = 1")
	if older {
		q = q.Where("created_at < ? OR (created_at = ? AND id < ?)", cur.CreatedAt, cur.CreatedAt, cur.ID).
			Order("created_at DESC, id DESC")
	} else {
		q = q.Where("created_at > ? OR (created_at = ? AND id > ?)", cur.CreatedAt, cur.CreatedAt, cur.ID).
			Order("created_at ASC, id ASC")
	}
	err = q.Limit(1).Find(&val).Error
	return val, err
}

// 上一篇: 发布时间更早的那篇
func GetLastArticle(db *gorm.DB, id int) (ArticlePaginationVO, error) {
	return adjacentArticle(db, id, true)
}

// 下一篇: 发布时间更晚的那篇
func GetNextArticle(db *gorm.DB, id int) (ArticlePaginationVO, error) {
	return adjacentArticle(db, id, false)
}

// 公开文章是否存在: 点赞前校验, 避免拿任意 id 往 Redis 和备份表里写垃圾数据
func IsArticlePublic(db *gorm.DB, id int) (bool, error) {
	var count int64
	err := db.Model(&Article{}).
		Where("id = ? AND is_delete = 0 AND status = ?", id, STATUS_PUBLIC).
		Count(&count).Error
	return count > 0, err
}

// 查询最新的 n 篇文章
func GetNewestList(db *gorm.DB, n int) (data []RecommendArticleVO, err error) {
	result := db.Model(&Article{}).
		Select("id, title, img, created_at").
		Where("is_delete = 0 AND status = 1").
		// 同一时间发布的, id 大的更新: 以前这里写的是 id ASC, 和列表、归档的兜底顺序相反
		Order("created_at DESC, id DESC").
		Limit(n).
		Find(&data)
	return data, result.Error
}

/*
前台搜索文章: 标题或正文命中关键字

只取渲染搜索结果需要的字段并限制条数, 以前是 SELECT * 且不限条数,
命中多少篇就把多少篇的完整正文全查回来, 只为截取关键字附近的一小段。
*/
func SearchArticle(db *gorm.DB, keyword string, limit int) (list []Article, err error) {
	terms := utils.SplitSearchTerms(keyword)
	if len(terms) == 0 {
		return list, nil
	}
	result := db.Model(&Article{}).
		Select("id", "title", "content").
		Where("is_delete = ? AND status = ?", false, STATUS_PUBLIC).
		Scopes(whereSearchTerms(terms)).
		Order(searchOrder(terms)).
		Limit(limit).
		Find(&list)
	return list, result.Error
}

// 每个词都要命中标题或正文: "gin 路由" 要求两处都出现, 顺序不限
func whereSearchTerms(terms []string) func(*gorm.DB) *gorm.DB {
	return func(db *gorm.DB) *gorm.DB {
		for _, term := range terms {
			like := containsLike(term)
			db = db.Where("(title LIKE ? ESCAPE '!' OR content LIKE ? ESCAPE '!')", like, like)
		}
		return db
	}
}

/*
搜索结果排序: 标题里命中的词越多越靠前, 同一档里按发布时间倒序 (和前台列表一致)。
以前按 id 倒序, 正文里顺带提了一句的文章会压在标题就是这个词的文章上面;
多词搜索时又只看「标题命中任意一个词」, 标题同时包含两个词的反而可能排在后面。
CASE WHEN ... LIKE 在 MySQL / SQLite 都能用。
*/
func searchOrder(terms []string) clause.OrderBy {
	parts := make([]string, 0, len(terms))
	vars := make([]any, 0, len(terms))
	for _, term := range terms {
		parts = append(parts, "CASE WHEN title LIKE ? ESCAPE '!' THEN 1 ELSE 0 END")
		vars = append(vars, containsLike(term))
	}
	sql := strings.Join(parts, " + ") + " DESC, created_at DESC, id DESC"
	return clause.OrderBy{Expression: clause.Expr{
		SQL:                sql,
		Vars:               vars,
		WithoutParentheses: true,
	}}
}

// SearchArticlePage 分页版搜索, 给独立搜索页用; 弹窗仍用上面的前 20 条。
// categoryID / tagID > 0 时只搜该分类 / 标签下的文章, series 非空时只搜该专栏;
// sort 为 "new" 时按发布时间倒序, 其余按相关度(标题命中优先);
// dateFrom / dateTo 非零值时按发布时间过滤, dateTo 是开区间上界(调用方传次日零点)。
func SearchArticlePage(db *gorm.DB, keyword string, categoryID, tagID int, series, sort string, dateFrom, dateTo time.Time, page, size int) (list []Article, total int64, err error) {
	terms := utils.SplitSearchTerms(keyword)
	if len(terms) == 0 {
		return list, 0, nil
	}
	query := db.Model(&Article{}).
		Where("is_delete = ? AND status = ?", false, STATUS_PUBLIC).
		Scopes(whereSearchTerms(terms))
	if !dateFrom.IsZero() {
		query = query.Where("created_at >= ?", dateFrom)
	}
	if !dateTo.IsZero() {
		query = query.Where("created_at < ?", dateTo)
	}
	if categoryID > 0 {
		query = query.Where("category_id = ?", categoryID)
	}
	if tagID > 0 {
		// 一篇多标签时也只按当前标签命中一次, 不会重复
		query = query.Joins("JOIN article_tag ON article_tag.article_id = article.id").
			Where("article_tag.tag_id = ?", tagID)
	}
	if series != "" {
		query = query.Where("series = ?", series)
	}

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	// 搜索结果也要带发布日期与分类: 结果列表里只有标题和摘要时
	// 分不清新旧, 也看不出属于哪个分类
	query = query.Select("id", "title", "content", "created_at", "category_id").
		Preload("Category")
	if sort == "new" {
		query = query.Order("created_at DESC, id DESC")
	} else {
		query = query.Order(searchOrder(terms))
	}
	err = query.Scopes(Paginate(page, size)).Find(&list).Error
	return list, total, err
}

/*
物理删除文章, 同时删除 [文章-标签] 关联 和 文章下的评论

返回被删除的行数和被删掉的评论 id:
评论的点赞数存在 Redis 里, 调用方需要拿这些 id 去清理, 否则会留下永远访问不到的数据
*/
func DeleteArticle(db *gorm.DB, ids []int) (rows int64, commentIds []int, err error) {
	err = db.Transaction(func(tx *gorm.DB) error {
		// 删除 [文章-标签] 关联
		if err := tx.Where("article_id IN ?", ids).Delete(&ArticleTag{}).Error; err != nil {
			return err
		}

		// 文章下的评论(含回复, 回复的 topic_id 与父评论一致)
		if err := tx.Model(&Comment{}).
			Where("type = ? AND topic_id IN ?", TYPE_ARTICLE, ids).
			Pluck("id", &commentIds).Error; err != nil {
			return err
		}
		if len(commentIds) > 0 {
			if err := tx.Where("id IN ?", commentIds).Delete(&Comment{}).Error; err != nil {
				return err
			}
		}

		// 物理删除是永久的, 指向这篇文章的通知点进去只会看到「文章不存在」;
		// 软删除(回收站)不动, 因为之后还能恢复
		if err := tx.Where("article_id IN ? AND type IN ?", ids,
			[]int{NOTIFY_COMMENT_REPLY, NOTIFY_ARTICLE_COMMENT}).
			Delete(&Notification{}).Error; err != nil {
			return err
		}

		// 修订历史也一起删, 否则正文快照永远留在库里
		if err := tx.Where("article_id IN ?", ids).Delete(&ArticleRevision{}).Error; err != nil {
			return err
		}

		// 收藏关系也要清: 文章都没了还留着行, 收藏总数会多算;
		// id 被新文章复用时还会直接继承旧文章的收藏
		if err := tx.Where("article_id IN ?", ids).Delete(&ArticleFavorite{}).Error; err != nil {
			return err
		}

		// 删除 [文章]
		result := tx.Where("id IN ?", ids).Delete(&Article{})
		if result.Error != nil {
			return result.Error
		}
		rows = result.RowsAffected

		return nil
	})
	if err != nil {
		return 0, nil, err
	}
	return rows, commentIds, nil
}

// 软删除文章（修改）
func UpdateArticleSoftDelete(db *gorm.DB, ids []int, isDelete bool) (int64, error) {
	result := db.Model(Article{}).
		Where("id IN ?", ids).
		Update("is_delete", isDelete)
	if result.Error != nil {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}

// 批量修改文章状态: 只用于私密 / 草稿。公开必须走编辑器,
// 那里会校验正文, 批量接口不能把空草稿直接发出去。
// 同时清掉定时时间: 已定时的文章被批量转成私密 / 草稿后不能到点又自己上线。
func UpdateArticleStatus(db *gorm.DB, ids []int, status int) (int64, error) {
	result := db.Model(Article{}).
		Where("id IN ?", ids).
		Updates(map[string]any{"status": status, "publish_at": nil})
	if result.Error != nil {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}

/*
normalizeSQLiteArticleTimes 把 SQLite 里非本地偏移的 created_at 转成本地偏移

SQLite 驱动把 time.Time 存成 RFC3339 文本, 带原始时区偏移。旧版 WordPress 导入
用的是 post_date_gmt(UTC), 于是库里同时存在 "...Z" 和 "...+08:00" 两种写法。
首页 / 归档 / 上一篇下一篇都按 created_at 排序, 日期筛选也是直接比较, 在 SQLite
上都是字符串比较: "2026-01-01T01:00:00Z"(本地 09:00) 会排到
"2026-01-01T08:00:00+08:00"(本地 08:00) 前面, 和真实发布时间相反。

统一成本地偏移后字符串序就是时间序。MySQL 的 DATETIME 不带时区, 不需要处理。
只跑一次, 已在本地偏移的行格式化后和原文相同, 直接跳过。
*/
func normalizeSQLiteArticleTimes(db *gorm.DB) error {
	if db.Dialector.Name() != "sqlite" {
		return nil
	}

	type articleTime struct {
		ID        int
		CreatedAt string
	}
	var rows []articleTime
	if err := db.Table("article").Select("id", "created_at").Scan(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		t, err := time.Parse(time.RFC3339Nano, row.CreatedAt)
		if err != nil {
			// 更老的格式或人工写进去的值, 不认识就不动
			continue
		}
		local := t.In(time.Local).Format(time.RFC3339Nano)
		if local == row.CreatedAt {
			continue
		}
		if err := db.Exec("UPDATE article SET created_at = ? WHERE id = ?", local, row.ID).Error; err != nil {
			return err
		}
	}
	return nil
}

// PublishAtDueExpr 返回「publish_at 已到点」的 SQL 片段。
// SQLite 把时间存成带时区偏移的文本, 直接 publish_at <= ? 是字符串比较:
// 库里是 +00:00(后台提交的 UTC), 参数是本地 +08:00 时墙钟相同就会提前 8 小时命中。
// datetime() 把两边都换算成 UTC 再比; MySQL 用 loc=Local 存储, 保持原样。
func PublishAtDueExpr(db *gorm.DB) string {
	if db.Dialector.Name() == "sqlite" {
		return "datetime(publish_at) <= datetime(?)"
	}
	return "publish_at <= ?"
}

// 把到点的定时文章转成公开: created_at 用 publish_at 覆盖, 前台按发布日期
// 排序时它就排在"刚发布"的位置; publish_at 清空, 之后不会被重复命中。
// 回收站里的不处理: 软删除只改 is_delete, status 仍是定时, 不排除的话
// 被删掉的文章会在回收站里悄悄变成公开, 恢复出来时直接上线, 违背原来的排期。
func PublishScheduledArticles(db *gorm.DB, now time.Time) (int64, error) {
	result := db.Model(&Article{}).
		Where("status = ? AND is_delete = ? AND publish_at IS NOT NULL AND "+PublishAtDueExpr(db),
			STATUS_SCHEDULED, false, now).
		Updates(map[string]any{
			"status":     STATUS_PUBLIC,
			"created_at": gorm.Expr("publish_at"),
			"publish_at": nil,
		})
	return result.RowsAffected, result.Error
}

// 把选中的定时文章立即转成公开, 不等 publish_at。
// 只动定时状态的: 传进来的 id 里混了草稿 / 已发布文章时原样不动, 由调用方
// 按 RowsAffected 告知用户跳过了几篇。空正文的定时文章也不发 —— 和批量接口
// 不放行公开是同一个理由, 不能绕开正文校验。
func PublishArticlesNow(db *gorm.DB, ids []int, now time.Time) (int64, error) {
	result := db.Model(&Article{}).
		Where("id IN ? AND status = ? AND is_delete = ? AND content <> ''", ids, STATUS_SCHEDULED, 0).
		Updates(map[string]any{
			"status":     STATUS_PUBLIC,
			"created_at": now,
			"publish_at": nil,
		})
	return result.RowsAffected, result.Error
}

// 批量修改文章分类: categoryID 传 0 表示移到「未分类」
func UpdateArticleCategory(db *gorm.DB, ids []int, categoryID int) (int64, error) {
	result := db.Model(Article{}).
		Where("id IN ?", ids).
		Update("category_id", categoryID)
	if result.Error != nil {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}

// 批量修改文章专栏: series 传空串表示移出专栏
func UpdateArticleSeries(db *gorm.DB, ids []int, series string) (int64, error) {
	result := db.Model(Article{}).
		Where("id IN ?", ids).
		Update("series", series)
	if result.Error != nil {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}

// 统计给定 id 里真实存在的文章数, 批量加标签前校验用 (回收站里的也算存在)
func CountArticlesByIDs(db *gorm.DB, ids []int) (int64, error) {
	var count int64
	err := db.Model(&Article{}).Where("id IN ?", ids).Count(&count).Error
	return count, err
}

/*
批量加 / 删文章标签

加: 每篇文章 × 每个标签一行, 唯一键冲突忽略 —— 重复点击、文章已经带这个标签
都算成功; 删: 只删指定的 (文章, 标签) 关联, 同一篇文章的其它标签不动。
*/
func BatchAddArticleTags(db *gorm.DB, articleIds, tagIds []int) error {
	if len(articleIds) == 0 || len(tagIds) == 0 {
		return nil
	}
	rows := make([]ArticleTag, 0, len(articleIds)*len(tagIds))
	for _, articleId := range articleIds {
		for _, tagId := range tagIds {
			rows = append(rows, ArticleTag{ArticleId: articleId, TagId: tagId})
		}
	}
	return db.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(rows, 500).Error
}

func BatchRemoveArticleTags(db *gorm.DB, articleIds, tagIds []int) (int64, error) {
	if len(articleIds) == 0 || len(tagIds) == 0 {
		return 0, nil
	}
	result := db.Where("article_id IN ? AND tag_id IN ?", articleIds, tagIds).Delete(&ArticleTag{})
	return result.RowsAffected, result.Error
}

// firstOrCreateByName: 并发保存同名分类 / 标签时, 两个事务可能都先 SELECT
// 未命中再 INSERT, 后插入的撞唯一索引会把整篇文章回滚。插入失败后按名字
// 再查一次: MySQL 在 REPEATABLE READ 下普通 SELECT 看不到别的事务刚提交的
// 行, 用锁读; SQLite 每条语句都看最新提交, 普通查询即可
func firstOrCreateByName(tx *gorm.DB, dest any, name string) error {
	createErr := tx.Where("name = ?", name).FirstOrCreate(dest).Error
	if createErr == nil {
		return nil
	}
	query := tx.Where("name = ?", name)
	if tx.Dialector.Name() == "mysql" {
		query = query.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	if err := query.First(dest).Error; err == nil {
		return nil
	}
	return createErr
}

// 新增/编辑文章, 同时根据 分类名称, 标签名称 维护关联表
func SaveOrUpdateArticle(db *gorm.DB, article *Article, categoryName string, tagNames []string) error {
	return db.Transaction(func(tx *gorm.DB) error {
		// 分类不存在则创建; 保存草稿时允许不选分类, 不能凭空建一个空名字的分类
		var result *gorm.DB
		if categoryName != "" {
			category := Category{Name: categoryName}
			if err := firstOrCreateByName(tx, &category, categoryName); err != nil {
				return err
			}
			article.CategoryId = category.ID
		} else if article.ID == 0 {
			article.CategoryId = 0
		}

		// 先 添加/更新 文章, 获取到其 ID
		if article.ID == 0 {
			result = tx.Create(&article)
		} else {
			// 更新前先确认文章存在: RowsAffected 区分不出「值没变」和「id 不存在」,
			// 不存在时直接创建关联 / 修订记录会留下孤儿数据
			var count int64
			if err := tx.Model(&Article{}).Where("id = ?", article.ID).Count(&count).Error; err != nil {
				return err
			}
			if count == 0 {
				return gorm.ErrRecordNotFound
			}
			// 用 Select 显式列出可写字段: struct Updates 会跳过零值,
			// 取消置顶(is_top=false)、清空简介/原文链接都写不进去。
			// 也不能更新 user_id: 管理员编辑别人的文章时 handler 会把自己的 id 放进来,
			// 直接 Updates 会把作者改成当前管理员
			result = tx.Model(&Article{}).Where("id", article.ID).
				Select("title", "desc", "content", "img", "type", "status", "is_top", "original_url", "series", "series_order", "category_id", "publish_at").
				Updates(article)
		}
		if result.Error != nil {
			return result.Error
		}

		// 清空文章标签关联
		result = tx.Delete(ArticleTag{}, "article_id", article.ID)
		if result.Error != nil {
			return result.Error
		}

		var articleTags []ArticleTag
		// 去重并去掉空标签: 前端标签输入可能带重复或空串, 重复会撞 article_tag 的联合主键,
		// 空串会在 tag 表里建出一个没有名字的标签
		seenTags := make(map[string]bool, len(tagNames))
		for _, tagName := range tagNames {
			tagName = strings.TrimSpace(tagName)
			if tagName == "" || seenTags[tagName] {
				continue
			}
			seenTags[tagName] = true
			// 标签不存在则创建
			tag := Tag{Name: tagName}
			if err := firstOrCreateByName(tx, &tag, tagName); err != nil {
				return err
			}
			articleTags = append(articleTags, ArticleTag{
				ArticleId: article.ID,
				TagId:     tag.ID,
			})
		}
		// 没有标签时不能调 Create, gorm 对空切片会直接报 ErrEmptySlice
		if len(articleTags) == 0 {
			return nil
		}
		result = tx.Create(&articleTags)
		return result.Error
	})
}

func UpdateArticleTop(db *gorm.DB, id int, isTop bool) error {
	// 文章可能已经被别的后台删了: 不先确认就会返回成功, 开关看着变了实际没改
	if err := EnsureExists(db, &Article{}, id); err != nil {
		return err
	}
	result := db.Model(&Article{Model: Model{ID: id}}).Update("is_top", isTop)
	return result.Error
}

// 导入 Markdown 文章: 状态为草稿, 不带分类和标签
//
// 以前会把分类/标签硬编码成 "学习"/"Golang" 并用 FirstOrCreate 建出来,
// 等于每次导入都可能给博客凭空多两条分类标签。导入本来就是草稿,
// 分类和标签留空, 由用户在后台编辑时自己补。
func ImportArticle(db *gorm.DB, userId int, title, content, img string) (*Article, error) {
	// 标题直接取文件名, 可以很长; article.title 是 varchar(100),
	// 超长时 MySQL 直接报「Data too long」, 整个导入失败。按 rune 截断, 别切半个汉字
	if runes := []rune(title); len(runes) > articleTitleLen {
		title = string(runes[:articleTitleLen])
	}
	article := Article{
		Title:   title,
		Content: content,
		Img:     img,
		Status:  STATUS_DRAFT,
		Type:    TYPE_ORIGINAL,
		UserId:  userId,
	}
	result := db.Create(&article)
	return &article, result.Error
}

/*
历史数据修复: article.user_id 曾经写入的是 user_info.id

Article.UserId 按模型定义关联 user_auth.id(后台权限、通知接收人都按这个 ID 走),
但保存文章时取过一次 auth.UserInfoId。两个自增 ID 在全新库里恰好一致,
在导入过数据或回滚过的库里就会错位: 文章作者显示成别人、评论通知发给别人。

只改「找不到对应账号、但能通过 user_info 找到」的行, 可以重复执行。
返回改写的行数。
*/
func ReconcileArticleAuthorIds(db *gorm.DB) (int64, error) {
	result := db.Exec(`
		UPDATE article SET user_id = (
			SELECT ua.id FROM user_auth ua WHERE ua.user_info_id = article.user_id
		)
		WHERE user_id NOT IN (SELECT id FROM user_auth)
		  AND EXISTS (SELECT 1 FROM user_auth ua WHERE ua.user_info_id = article.user_id)`)
	return result.RowsAffected, result.Error
}
