package model

import (
	"time"

	"gorm.io/gorm"
)

// SitemapArticle 站点地图 / RSS 需要的最小字段集, Content 只在 RSS 全文时填充
type SitemapArticle struct {
	ID        int
	Title     string
	Desc      string
	Content   string
	UpdatedAt time.Time
	CreatedAt time.Time
}

// GetPublicArticlesForFeed 按发布时间倒序取公开文章, limit <= 0 表示不限制(站点地图用)
func GetPublicArticlesForFeed(db *gorm.DB, limit int) ([]SitemapArticle, error) {
	return getPublicArticles(db, limit, "id, title, `desc`, updated_at, created_at")
}

// GetPublicArticlesForRSS 同 GetPublicArticlesForFeed, 但带上正文, 供 RSS 输出全文
func GetPublicArticlesForRSS(db *gorm.DB, limit int) ([]SitemapArticle, error) {
	return getPublicArticles(db, limit, "id, title, `desc`, content, updated_at, created_at")
}

func getPublicArticles(db *gorm.DB, limit int, columns string) ([]SitemapArticle, error) {
	list := make([]SitemapArticle, 0, 32)
	query := db.Model(&Article{}).
		Select(columns).
		Where("is_delete = 0 AND status = ?", STATUS_PUBLIC).
		Order("created_at DESC")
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
