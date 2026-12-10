package model

import (
	"strings"
	"time"

	"gorm.io/gorm"
)

// SitemapArticle 站点地图 / RSS 需要的最小字段集, Content 只在 RSS 全文时填充
type SitemapArticle struct {
	ID         int
	Title      string
	Desc       string
	Content    string
	Img        string
	CategoryId int
	UpdatedAt  time.Time
	CreatedAt  time.Time
}

// GetPublicArticlesForFeed 按发布时间倒序取公开文章, limit <= 0 表示不限制(站点地图用)
func GetPublicArticlesForFeed(db *gorm.DB, limit int) ([]SitemapArticle, error) {
	return getPublicArticles(db, limit, "id, title, `desc`, updated_at, created_at")
}

// GetPublicArticlesForRSS 同 GetPublicArticlesForFeed, 但带上正文和分类, 供 RSS 输出全文与分类
func GetPublicArticlesForRSS(db *gorm.DB, limit int) ([]SitemapArticle, error) {
	return getPublicArticles(db, limit, "id, title, `desc`, content, category_id, updated_at, created_at")
}

// GetPublicArticlesForRSSBySeries 只取某个专栏的公开文章, 供单专栏订阅;
// 专栏按更新时间倒序, 和全站 RSS 的排序一致
func GetPublicArticlesForRSSBySeries(db *gorm.DB, series string, limit int) ([]SitemapArticle, error) {
	list := make([]SitemapArticle, 0, 32)
	series = strings.TrimSpace(series)
	if series == "" {
		return list, nil
	}
	query := db.Model(&Article{}).
		Select("id, title, `desc`, content, category_id, updated_at, created_at").
		Where("is_delete = 0 AND status = ? AND series = ?", STATUS_PUBLIC, series).
		Order("updated_at DESC, id DESC")
	if limit > 0 {
		query = query.Limit(limit)
	}
	err := query.Scan(&list).Error
	return list, err
}

// GetPublicArticlesForRSSByCategory 只取某个分类的公开文章, 供按分类订阅
func GetPublicArticlesForRSSByCategory(db *gorm.DB, categoryId, limit int) ([]SitemapArticle, error) {
	list := make([]SitemapArticle, 0, 32)
	if categoryId <= 0 {
		return list, nil
	}
	query := db.Model(&Article{}).
		Select("id, title, `desc`, content, category_id, updated_at, created_at").
		Where("is_delete = 0 AND status = ? AND category_id = ?", STATUS_PUBLIC, categoryId).
		Order("updated_at DESC, id DESC")
	if limit > 0 {
		query = query.Limit(limit)
	}
	err := query.Scan(&list).Error
	return list, err
}

// GetPublicArticlesForRSSByTag 只取某个标签的公开文章, 供按标签订阅
func GetPublicArticlesForRSSByTag(db *gorm.DB, tagId, limit int) ([]SitemapArticle, error) {
	list := make([]SitemapArticle, 0, 32)
	if tagId <= 0 {
		return list, nil
	}
	query := db.Model(&Article{}).
		Joins("JOIN article_tag ON article_tag.article_id = article.id").
		Select("article.id, article.title, article.`desc`, article.content, article.category_id, article.updated_at, article.created_at").
		Where("article.is_delete = 0 AND article.status = ? AND article_tag.tag_id = ?", STATUS_PUBLIC, tagId).
		Order("article.updated_at DESC, article.id DESC")
	if limit > 0 {
		query = query.Limit(limit)
	}
	err := query.Scan(&list).Error
	return list, err
}

// GetPublicArticlesForHome 首页快照需要的最小字段集。
// 排序必须和前台首页一致: 置顶优先, 其余按发布时间倒序 (导入的旧文 id 大但时间早)。
func GetPublicArticlesForHome(db *gorm.DB, limit int) ([]SitemapArticle, error) {
	list := make([]SitemapArticle, 0, limit)
	err := db.Model(&Article{}).
		Select("id, title, `desc`, created_at").
		Where("is_delete = 0 AND status = ?", STATUS_PUBLIC).
		Order("is_top DESC, created_at DESC, id DESC").
		Limit(limit).
		Scan(&list).Error
	return list, err
}

// GetPublicArticleByID 取一篇公开文章的正文, 供爬虫 HTML 快照使用
func GetPublicArticleByID(db *gorm.DB, id int) (*SitemapArticle, error) {
	article := &SitemapArticle{}
	err := db.Model(&Article{}).
		Select("id, title, `desc`, content, img, category_id, updated_at, created_at").
		Where("id = ? AND is_delete = 0 AND status = ?", id, STATUS_PUBLIC).
		Take(article).Error
	if err != nil {
		return nil, err
	}
	return article, nil
}

// GetPublicArticlesByCategory 取某分类下的公开文章, 供爬虫的分类 HTML 快照列出文章入口
func GetPublicArticlesByCategory(db *gorm.DB, categoryID, limit int) ([]SitemapArticle, error) {
	list := make([]SitemapArticle, 0, 32)
	err := db.Model(&Article{}).
		Select("id, title, `desc`, created_at").
		Where("is_delete = 0 AND status = ? AND category_id = ?", STATUS_PUBLIC, categoryID).
		// 和前台列表一致: 置顶优先, 其余按发布时间 (导入的旧文 id 大但时间早)
		Order("is_top DESC, created_at DESC, id DESC").
		Limit(limit).
		Scan(&list).Error
	return list, err
}

// GetPublicArticlesByTag 取某标签下的公开文章
func GetPublicArticlesByTag(db *gorm.DB, tagID, limit int) ([]SitemapArticle, error) {
	list := make([]SitemapArticle, 0, 32)
	err := db.Model(&Article{}).
		Select("article.id, article.title, article.`desc`, article.created_at").
		Joins("JOIN article_tag ON article_tag.article_id = article.id").
		Where("article.is_delete = 0 AND article.status = ? AND article_tag.tag_id = ?", STATUS_PUBLIC, tagID).
		Order("article.is_top DESC, article.created_at DESC, article.id DESC").
		Limit(limit).
		Scan(&list).Error
	return list, err
}

func getPublicArticles(db *gorm.DB, limit int, columns string) ([]SitemapArticle, error) {
	list := make([]SitemapArticle, 0, 32)
	query := db.Model(&Article{}).
		Select(columns).
		Where("is_delete = 0 AND status = ?", STATUS_PUBLIC).
		Order("created_at DESC, id DESC")
	if limit > 0 {
		query = query.Limit(limit)
	}
	err := query.Scan(&list).Error
	return list, err
}

// SitemapTalk 说说只需 id 和更新时间, 正文不进站点地图
type SitemapTalk struct {
	ID        int
	UpdatedAt time.Time
}

// GetPublicTalksForSitemap 取公开说说, 私密的不能被抓到
func GetPublicTalksForSitemap(db *gorm.DB, limit int) ([]SitemapTalk, error) {
	list := make([]SitemapTalk, 0, 32)
	query := db.Model(&Talk{}).
		Select("id", "updated_at").
		Where("status = ?", STATUS_PUBLIC).
		Order("id DESC")
	if limit > 0 {
		query = query.Limit(limit)
	}
	err := query.Scan(&list).Error
	return list, err
}

// SitemapTerm 分类 / 标签页只需要 id, 没有文章的页面是空的, 不进站点地图
type SitemapTerm struct {
	ID int
}

// GetPublicCategoriesForSitemap 只取至少有一篇公开文章的分类
func GetPublicCategoriesForSitemap(db *gorm.DB) ([]SitemapTerm, error) {
	list := make([]SitemapTerm, 0, 16)
	err := db.Table("category c").
		Select("c.id").
		Joins("JOIN article a ON a.category_id = c.id AND a.is_delete = 0 AND a.status = ?", STATUS_PUBLIC).
		Group("c.id").
		Order("c.id").
		Scan(&list).Error
	return list, err
}

// GetPublicTagsForSitemap 同理, 只取至少有一篇公开文章的标签
func GetPublicTagsForSitemap(db *gorm.DB) ([]SitemapTerm, error) {
	list := make([]SitemapTerm, 0, 32)
	err := db.Table("tag t").
		Select("t.id").
		Joins("JOIN article_tag at ON at.tag_id = t.id").
		Joins("JOIN article a ON a.id = at.article_id AND a.is_delete = 0 AND a.status = ?", STATUS_PUBLIC).
		Group("t.id").
		Order("t.id").
		Scan(&list).Error
	return list, err
}

// GetCategoryNamesByIDs 批量取分类名, 避免 RSS 每篇文章都查一次
func GetCategoryNamesByIDs(db *gorm.DB, ids []int) (map[int]string, error) {
	names := make(map[int]string, len(ids))
	if len(ids) == 0 {
		return names, nil
	}
	var rows []struct {
		ID   int
		Name string
	}
	err := db.Model(&Category{}).Select("id", "name").Where("id IN ?", ids).Scan(&rows).Error
	for _, row := range rows {
		names[row.ID] = row.Name
	}
	return names, err
}
