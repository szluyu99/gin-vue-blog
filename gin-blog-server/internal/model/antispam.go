package model

import (
	"regexp"
	"time"

	"gorm.io/gorm"
)

/*
评论 / 留言的轻量反垃圾

没有引入第三方过滤服务, 只挡住最影响阅读的两种:
  1. 一条内容里塞大量链接(典型的外链广告)
  2. 同一用户短时间内重复提交一模一样的内容(连点 / 脚本)

关键词过滤留给各站自己决定, 不做在代码里 —— 误伤成本比收益高。
*/

const (
	// 一条评论最多允许的链接数, 超过直接拒绝
	maxContentLinks = 3
	// 重复内容判定窗口
	duplicateWindow = 5 * time.Minute
)

var linkPattern = regexp.MustCompile(`(?i)https?://|www\.`)

// CountLinks 统计正文里看起来像链接的片段, 不解析 URL
func CountLinks(content string) int {
	return len(linkPattern.FindAllStringIndex(content, -1))
}

// TooManyLinks 链接数超限
func TooManyLinks(content string) bool {
	return CountLinks(content) > maxContentLinks
}

// HasRecentDuplicateComment 同一用户在窗口内发过完全相同的内容
func HasRecentDuplicateComment(db *gorm.DB, userId int, content string) (bool, error) {
	var count int64
	err := db.Model(&Comment{}).
		Where("user_id = ? AND content = ? AND created_at >= ?", userId, content, time.Now().Add(-duplicateWindow)).
		Count(&count).Error
	return count > 0, err
}

// HasRecentDuplicateMessage 留言没有账号, 按昵称 + 内容判断
func HasRecentDuplicateMessage(db *gorm.DB, nickname, content string) (bool, error) {
	var count int64
	err := db.Model(&Message{}).
		Where("nickname = ? AND content = ? AND created_at >= ?", nickname, content, time.Now().Add(-duplicateWindow)).
		Count(&count).Error
	return count > 0, err
}
