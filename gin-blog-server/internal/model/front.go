package model

import (
	"gorm.io/gorm"
)

type FrontHomeVO struct {
	ArticleCount  int64             `json:"article_count"`  // 文章数量
	UserCount     int64             `json:"user_count"`     // 用户数量
	MessageCount  int64             `json:"message_count"`  // 留言数量
	CategoryCount int64             `json:"category_count"` // 分类数量
	TagCount      int64             `json:"tag_count"`      // 标签数量
	ViewCount     int64             `json:"view_count"`     // 访问量
	Config        map[string]string `json:"blog_config"`    // 博客信息
	// PageList      []Page            `json:"page_list"`      // 页面列表
}

// GetFrontCounts 首页的 5 个统计数; 配置项单独缓存, 不在这个查询里
func GetFrontCounts(db *gorm.DB) (data FrontHomeVO, err error) {
	result := db.Model(&Article{}).Where("status = ? AND is_delete = ?", 1, 0).Count(&data.ArticleCount)
	if result.Error != nil {
		return data, result.Error
	}

	result = db.Model(&UserAuth{}).Count(&data.UserCount)
	if result.Error != nil {
		return data, result.Error
	}

	// 只数审核通过的: 和留言墙展示的一致, 也不对外暴露待审核 (常是垃圾) 留言的数量
	result = db.Model(&Message{}).Where("is_review = ?", true).Count(&data.MessageCount)
	if result.Error != nil {
		return data, result.Error
	}

	result = db.Model(&Category{}).Count(&data.CategoryCount)
	if result.Error != nil {
		return data, result.Error
	}

	result = db.Model(&Tag{}).Count(&data.TagCount)
	if result.Error != nil {
		return data, result.Error
	}

	return data, nil
}

func GetFrontStatistics(db *gorm.DB) (data FrontHomeVO, err error) {
	data, err = GetFrontCounts(db)
	if err != nil {
		return data, err
	}

	data.Config, err = GetConfigMap(db)
	if err != nil {
		return data, err
	}

	return data, nil
}
