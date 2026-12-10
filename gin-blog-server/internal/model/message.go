package model

import (
	"time"

	"gorm.io/gorm"
)

type Message struct {
	Model
	Nickname  string `gorm:"type:varchar(50);comment:昵称" json:"nickname"`
	Avatar    string `gorm:"type:varchar(1024);comment:头像地址" json:"avatar"`
	Content   string `gorm:"type:varchar(255);comment:留言内容" json:"content"`
	IpAddress string `gorm:"type:varchar(50);comment:IP 地址" json:"ip_address"`
	IpSource  string `gorm:"type:varchar(255);comment:IP 来源" json:"ip_source"`
	Speed     int    `gorm:"type:tinyint(1);comment:弹幕速度" json:"speed"`
	IsReview  bool   `json:"is_review"`
}

// 前台弹幕墙最多展示最近多少条留言
const PublicMessageLimit = 500

/*
前台弹幕墙用的留言: 不带 IP 和属地

原来前台接口直接返回 Message 全部字段, 任何访客都能拿到每条留言 (可以匿名发) 的
发送者 IP 与属地; 而且不分页, 留言越多一次下发越多。只查展示要用的列, 并限制条数。
*/
type PublicMessage struct {
	ID        int       `json:"id"`
	CreatedAt time.Time `json:"created_at"`
	Nickname  string    `json:"nickname"`
	Avatar    string    `json:"avatar"`
	Content   string    `json:"content"`
	Speed     int       `json:"speed"`
}

func GetPublicMessages(db *gorm.DB, limit int) ([]PublicMessage, error) {
	list := make([]PublicMessage, 0)
	err := db.Model(&Message{}).
		Select("id", "created_at", "nickname", "avatar", "content", "speed").
		Where("is_review = ?", true).
		Order("created_at DESC, id DESC").
		Limit(limit).
		Find(&list).Error
	return list, err
}

func GetMessageList(db *gorm.DB, num, size int, nickname, content string, isReview *bool, dateFrom, dateTo time.Time) (list []Message, total int64, err error) {
	db = db.Model(&Message{})

	if nickname != "" {
		db = db.Where("nickname LIKE ? ESCAPE '!'", containsLike(nickname))
	}
	if content != "" {
		db = db.Where("content LIKE ? ESCAPE '!'", containsLike(content))
	}

	if isReview != nil {
		db = db.Where("is_review = ?", isReview)
	}
	// 留言时间范围, dateTo 是调用方算好的次日零点 (开区间)
	if !dateFrom.IsZero() {
		db = db.Where("created_at >= ?", dateFrom)
	}
	if !dateTo.IsZero() {
		db = db.Where("created_at < ?", dateTo)
	}

	db.Count(&total)
	result := db.Order("created_at DESC, id DESC").Scopes(Paginate(num, size)).Find(&list)
	return list, total, result.Error
}

func DeleteMessages(db *gorm.DB, ids []int) (int64, error) {
	result := db.Where("id in ?", ids).Delete(&Message{})
	return result.RowsAffected, result.Error
}

func UpdateMessagesReview(db *gorm.DB, ids []int, isReview bool) (int64, error) {
	result := db.Model(&Message{}).Where("id in ?", ids).Update("is_review", isReview)
	return result.RowsAffected, result.Error
}

func SaveMessage(db *gorm.DB, nickname, avatar, content, address, source string, speed int, isReview bool) (*Message, error) {
	message := Message{
		Nickname:  nickname,
		Avatar:    avatar,
		Content:   content,
		IpAddress: address,
		IpSource:  source,
		Speed:     speed,
		IsReview:  isReview,
	}

	result := db.Create(&message)
	return &message, result.Error
}
