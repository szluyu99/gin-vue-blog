package model

import (
	"time"

	"gorm.io/gorm"
)

// SitemapArticle 站点地图 / RSS 需要的最小字段集
type SitemapArticle struct {
	ID        int
	Title     string
	Desc      string
	UpdatedAt time.Time
	CreatedAt time.Time
}

// GetPublicArticlesForFeed 按发布时间倒序取公开文章, limit <= 0 表示不限制(站点地图用)
func GetPublicArticlesForFeed(db *gorm.DB, limit int) ([]SitemapArticle, error) {
	list := make([]SitemapArticle, 0, 32)
	query := db.Model(&Article{}).
		Select("id, title, `desc`, updated_at, created_at").
		Where("is_delete = 0 AND status = ?", STATUS_PUBLIC).
		Order("created_at DESC")
	if limit > 0 {
		query = query.Limit(limit)
	}
	err := query.Scan(&list).Error
	return list, err
}
