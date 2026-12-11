package model

import (
	"gorm.io/gorm"
)

// 通知类型
//
// ArticleId 里存的是主题 id: 1/2 是文章 id, 3/4 是说说 id。
// 列名是历史原因没改, 查询时按类型区分, 别把说说 id 当文章 id 去 join。
const (
	NOTIFY_COMMENT_REPLY   = iota + 1 // 文章评论被回复
	NOTIFY_ARTICLE_COMMENT            // 自己的文章收到评论
	NOTIFY_TALK_REPLY                 // 说说评论被回复
	NOTIFY_TALK_COMMENT               // 自己的说说收到评论
)

/*
站内通知

邮件功能默认关闭, 所以「别人回复了你」这类事件原本完全没有出口 —— 只有主动回访
才看得到。这张表让评论区能真正对话, 且不依赖 SMTP 或任何外部服务。

关联信息存 id 而不是整份拷贝: 文章改了标题、用户换了昵称之后, 通知里显示的
应该跟着变, 而不是留下一条对不上的旧快照。所以列表查询用 join 取昵称和标题。
只有评论内容截断存了一份, 因为评论可能被删, 但通知里那句摘要仍然要看得到。
*/
type Notification struct {
	Model

	UserId     int    `gorm:"index:idx_notify_user,priority:1;comment:接收者(user_auth_id)" json:"user_id"`
	FromUserId int    `gorm:"comment:触发者(user_auth_id)" json:"from_user_id"`
	Type       int    `gorm:"type:tinyint;comment:类型(1-评论被回复 2-文章被评论)" json:"type"`
	ArticleId  int    `gorm:"comment:关联文章, 用于前台跳转" json:"article_id"`
	CommentId  int    `gorm:"comment:触发的评论" json:"comment_id"`
	Content    string `gorm:"type:varchar(500);comment:触发时的评论摘要" json:"content"`
	IsRead     bool   `gorm:"index:idx_notify_user,priority:2;comment:是否已读" json:"is_read"`
}

// 列表项: 昵称、头像、文章标题都是查询时 join 出来的, 不落库
type NotificationVO struct {
	Notification

	FromNickname string `json:"from_nickname"`
	FromAvatar   string `json:"from_avatar"`
	ArticleTitle string `json:"article_title"`
}

// 通知列表只是摘要, 详情点进文章看, 所以长评论截断
const notifyContentLimit = 100

func AddNotification(db *gorm.DB, n *Notification) error {
	// 按 rune 截断, 按字节切会把中文切成半个字符
	if runes := []rune(n.Content); len(runes) > notifyContentLimit {
		n.Content = string(runes[:notifyContentLimit]) + "..."
	}
	return db.Create(n).Error
}

// 某个用户的通知列表, isRead 为 nil 表示不过滤
func GetNotificationList(db *gorm.DB, userId, page, size int, isRead *bool, kind string) (list []NotificationVO, total int64, err error) {
	list = make([]NotificationVO, 0)

	filter := func(d *gorm.DB) *gorm.DB {
		d = d.Where("n.user_id = ?", userId)
		if isRead != nil {
			d = d.Where("n.is_read = ?", *isRead)
		}
		// 回复 vs 评论: 文章 / 说说的通知各占一类
		switch kind {
		case "reply":
			d = d.Where("n.type IN ?", []int{NOTIFY_COMMENT_REPLY, NOTIFY_TALK_REPLY})
		case "comment":
			d = d.Where("n.type IN ?", []int{NOTIFY_ARTICLE_COMMENT, NOTIFY_TALK_COMMENT})
		}
		return d
	}

	if err := db.Table("notification n").Scopes(filter).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	// 触发者昵称/头像在 user_info 上, 而通知里存的是 user_auth_id, 中间要过一层
	result := db.Table("notification n").
		Scopes(filter).
		Joins("LEFT JOIN user_auth ua ON ua.id = n.from_user_id").
		Joins("LEFT JOIN user_info ui ON ui.id = ua.user_info_id").
		// 只有文章类通知才 join 文章: 说说通知的 article_id 是说说 id, 会和文章 id 撞上,
		// 不加类型条件会显示成另一篇文章的标题
		Joins("LEFT JOIN article a ON a.id = n.article_id AND n.type IN (?, ?)", NOTIFY_COMMENT_REPLY, NOTIFY_ARTICLE_COMMENT).
		Select("n.*, ui.nickname AS from_nickname, ui.avatar AS from_avatar, a.title AS article_title").
		Order("n.id DESC").
		Scopes(Paginate(page, size)).
		Find(&list)

	return list, total, result.Error
}

func GetUnreadNotificationCount(db *gorm.DB, userId int) (count int64, err error) {
	err = db.Model(&Notification{}).
		Where("user_id = ? AND is_read = ?", userId, false).
		Count(&count).Error
	return count, err
}

// 标记已读
//
// 必须带 user_id 条件: 只按 id 更新的话, 任何登录用户都能把别人的通知标成已读
func ReadNotifications(db *gorm.DB, userId int, ids []int) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	result := db.Model(&Notification{}).
		Where("user_id = ? AND id IN ?", userId, ids).
		Update("is_read", true)
	return result.RowsAffected, result.Error
}

func ReadAllNotifications(db *gorm.DB, userId int) (int64, error) {
	result := db.Model(&Notification{}).
		Where("user_id = ? AND is_read = ?", userId, false).
		Update("is_read", true)
	return result.RowsAffected, result.Error
}

func DeleteNotifications(db *gorm.DB, userId int, ids []int) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	result := db.Where("user_id = ? AND id IN ?", userId, ids).Delete(&Notification{})
	return result.RowsAffected, result.Error
}

/*
评论产生的通知

规则:
  - 回复别人 -> 通知被回复者(NOTIFY_COMMENT_REPLY)
  - 在文章下发顶级评论 -> 通知文章作者(NOTIFY_ARTICLE_COMMENT)
  - 自己回复自己、自己评论自己的文章都不通知
  - 只有文章下的评论才通知: 友链/说说页的评论没有可跳转的目标

待审核的评论先不通知, 否则等于把还没过审的内容推给了对方;
过审时由后台审核动作再触发一次(见 ReviewComments)。

返回创建出来的通知, 调用方可以接着发邮件; 没有产生通知时返回 nil。
*/
func NotifyOnComment(db *gorm.DB, comment *Comment) (*Notification, error) {
	if comment == nil || !comment.IsReview {
		return nil, nil
	}

	// 主题类型决定「通知谁」和「通知类型」; 另外两种 (友链) 不通知
	var receiver, typ int
	switch comment.Type {
	case TYPE_ARTICLE:
		receiver, typ = comment.ReplyUserId, NOTIFY_COMMENT_REPLY
		if receiver == 0 {
			// 顶级评论: 通知文章作者
			var authorId int
			if err := db.Model(&Article{}).
				Select("user_id").
				Where("id = ?", comment.TopicId).
				Scan(&authorId).Error; err != nil {
				return nil, err
			}
			receiver, typ = authorId, NOTIFY_ARTICLE_COMMENT
		}
	case TYPE_TALK:
		receiver, typ = comment.ReplyUserId, NOTIFY_TALK_REPLY
		if receiver == 0 {
			// 顶级评论: 通知说说作者
			var authorId int
			if err := db.Model(&Talk{}).
				Select("user_id").
				Where("id = ?", comment.TopicId).
				Scan(&authorId).Error; err != nil {
				return nil, err
			}
			receiver, typ = authorId, NOTIFY_TALK_COMMENT
		}
	default:
		return nil, nil
	}

	if receiver == 0 || receiver == comment.UserId {
		return nil, nil
	}

	// 同一条评论只通知一次: 管理员把它退回待审后又重新通过时, 不该再发一条同样的
	// 「有人回复了你」; 通知是按评论 id 唯一的, 新评论有自己的 id
	var exists int64
	if err := db.Model(&Notification{}).
		Where("user_id = ? AND type = ? AND comment_id = ?", receiver, typ, comment.ID).
		Count(&exists).Error; err != nil {
		return nil, err
	}
	if exists > 0 {
		return nil, nil
	}

	n := &Notification{
		UserId:     receiver,
		FromUserId: comment.UserId,
		Type:       typ,
		ArticleId:  comment.TopicId,
		CommentId:  comment.ID,
		Content:    comment.Content,
	}
	return n, AddNotification(db, n)
}

// 邮件提醒需要的收件人信息, 都从关联表实时查:
// 用户改了邮箱 / 文章改了标题, 发的应该是新的
type NotifyEmailTarget struct {
	Email        string
	Nickname     string
	ArticleTitle string
	Commenter    string
}

func GetNotifyEmailTarget(db *gorm.DB, n *Notification) (*NotifyEmailTarget, error) {
	if n == nil {
		return nil, nil
	}
	target := &NotifyEmailTarget{}

	// 接收者: user_auth -> user_info(email / nickname)
	err := db.Table("user_auth ua").
		Joins("LEFT JOIN user_info ui ON ui.id = ua.user_info_id").
		Where("ua.id = ?", n.UserId).
		Select("ui.email AS email, ui.nickname AS nickname").
		Scan(target).Error
	if err != nil {
		return nil, err
	}
	// 同样的原因: 只有文章类通知才查标题
	if n.ArticleId > 0 && (n.Type == NOTIFY_COMMENT_REPLY || n.Type == NOTIFY_ARTICLE_COMMENT) {
		if err := db.Model(&Article{}).Where("id = ?", n.ArticleId).
			Pluck("title", &target.ArticleTitle).Error; err != nil {
			return nil, err
		}
	}
	// 触发者昵称, 邮件里要写清楚是谁
	if err := db.Table("user_auth ua").
		Joins("LEFT JOIN user_info ui ON ui.id = ua.user_info_id").
		Where("ua.id = ?", n.FromUserId).
		Pluck("ui.nickname", &target.Commenter).Error; err != nil {
		return nil, err
	}

	return target, nil
}
