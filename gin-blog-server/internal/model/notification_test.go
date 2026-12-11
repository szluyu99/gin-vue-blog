package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

func seedNotifyUser(t *testing.T, db *gorm.DB, nickname string) *UserAuth {
	t.Helper()
	auth := UserAuth{Username: nickname, Password: "x", UserInfo: &UserInfo{Nickname: nickname, Avatar: "a.png"}}
	assert.Nil(t, db.Create(&auth).Error)
	return &auth
}

// 列表要把触发者昵称头像和文章标题 join 出来, 而不是在通知里存快照
func TestNotificationList(t *testing.T) {
	db := newModelDB(t)
	me := seedNotifyUser(t, db, "me")
	other := seedNotifyUser(t, db, "other")
	article := seedArticle(t, db, Article{Title: "被评论的文章", Status: STATUS_PUBLIC, UserId: me.ID})

	assert.Nil(t, AddNotification(db, &Notification{
		UserId: me.ID, FromUserId: other.ID, Type: NOTIFY_ARTICLE_COMMENT,
		ArticleId: article.ID, CommentId: 1, Content: "写得不错",
	}))
	// 别人的通知不能出现在我的列表里
	assert.Nil(t, AddNotification(db, &Notification{
		UserId: other.ID, FromUserId: me.ID, Type: NOTIFY_COMMENT_REPLY,
		ArticleId: article.ID, CommentId: 2, Content: "多谢",
	}))

	list, total, err := GetNotificationList(db, me.ID, 1, 10, nil, "")
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Len(t, list, 1)
	assert.Equal(t, "other", list[0].FromNickname)
	assert.Equal(t, "a.png", list[0].FromAvatar)
	assert.Equal(t, "被评论的文章", list[0].ArticleTitle)
	assert.False(t, list[0].IsRead)
}

// 按类型筛选: reply 只含回复, comment 只含评论, 空 / 未知为全部
func TestNotificationListFilterByKind(t *testing.T) {
	db := newModelDB(t)
	me := seedNotifyUser(t, db, "me")
	other := seedNotifyUser(t, db, "other")

	for _, typ := range []int{NOTIFY_COMMENT_REPLY, NOTIFY_ARTICLE_COMMENT, NOTIFY_TALK_REPLY, NOTIFY_TALK_COMMENT} {
		assert.Nil(t, AddNotification(db, &Notification{
			UserId: me.ID, FromUserId: other.ID, Type: typ, Content: "x",
		}))
	}

	for _, tc := range []struct {
		kind string
		want int64
	}{
		{"", 4},
		{"reply", 2},
		{"comment", 2},
		{"unknown", 4},
	} {
		list, total, err := GetNotificationList(db, me.ID, 1, 10, nil, tc.kind)
		assert.Nil(t, err)
		assert.Equal(t, tc.want, total, tc.kind)
		assert.Len(t, list, int(tc.want), tc.kind)
	}
}

func TestNotificationUnreadAndRead(t *testing.T) {
	db := newModelDB(t)
	me := seedNotifyUser(t, db, "me")
	other := seedNotifyUser(t, db, "other")

	var ids []int
	for i := 0; i < 3; i++ {
		n := Notification{UserId: me.ID, FromUserId: other.ID, Type: NOTIFY_COMMENT_REPLY, Content: "x"}
		assert.Nil(t, AddNotification(db, &n))
		ids = append(ids, n.ID)
	}
	// 别人的一条, 用来验证越权
	his := Notification{UserId: other.ID, FromUserId: me.ID, Type: NOTIFY_COMMENT_REPLY, Content: "y"}
	assert.Nil(t, AddNotification(db, &his))

	count, err := GetUnreadNotificationCount(db, me.ID)
	assert.Nil(t, err)
	assert.Equal(t, int64(3), count)

	rows, err := ReadNotifications(db, me.ID, ids[:1])
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)

	count, _ = GetUnreadNotificationCount(db, me.ID)
	assert.Equal(t, int64(2), count)

	// 只看未读
	unread := false
	list, total, err := GetNotificationList(db, me.ID, 1, 10, &unread, "")
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.Len(t, list, 2)

	// 越权: 带上别人的 id 也改不动
	rows, err = ReadNotifications(db, me.ID, []int{his.ID})
	assert.Nil(t, err)
	assert.Zero(t, rows)
	count, _ = GetUnreadNotificationCount(db, other.ID)
	assert.Equal(t, int64(1), count)

	rows, err = ReadAllNotifications(db, me.ID)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), rows)
	count, _ = GetUnreadNotificationCount(db, me.ID)
	assert.Zero(t, count)
}

func TestNotificationDelete(t *testing.T) {
	db := newModelDB(t)
	me := seedNotifyUser(t, db, "me")
	other := seedNotifyUser(t, db, "other")

	mine := Notification{UserId: me.ID, FromUserId: other.ID, Content: "x"}
	assert.Nil(t, AddNotification(db, &mine))
	his := Notification{UserId: other.ID, FromUserId: me.ID, Content: "y"}
	assert.Nil(t, AddNotification(db, &his))

	// 空 id 列表不该删掉任何东西
	rows, err := DeleteNotifications(db, me.ID, nil)
	assert.Nil(t, err)
	assert.Zero(t, rows)

	rows, err = DeleteNotifications(db, me.ID, []int{mine.ID, his.ID})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows, "只能删自己的")

	var left int64
	db.Model(&Notification{}).Count(&left)
	assert.Equal(t, int64(1), left)
}

// 长内容按 rune 截断: 按字节切会把中文切成半个字符
func TestNotificationContentTruncate(t *testing.T) {
	db := newModelDB(t)
	me := seedNotifyUser(t, db, "me")

	long := ""
	for i := 0; i < 150; i++ {
		long += "中"
	}
	n := Notification{UserId: me.ID, Content: long}
	assert.Nil(t, AddNotification(db, &n))

	assert.Equal(t, notifyContentLimit+3, len([]rune(n.Content)))
	assert.True(t, []rune(n.Content)[notifyContentLimit] == '.')
}

// 通知的产生规则
func TestNotifyOnComment(t *testing.T) {
	db := newModelDB(t)
	author := seedNotifyUser(t, db, "author")
	guest := seedNotifyUser(t, db, "guest")
	article := seedArticle(t, db, Article{Title: "文章", Status: STATUS_PUBLIC, UserId: author.ID})

	countFor := func(userId int) int64 {
		c, err := GetUnreadNotificationCount(db, userId)
		assert.Nil(t, err)
		return c
	}
	// 返回创建出的通知, 没有产生时是 nil
	notify := func(c *Comment) *Notification {
		n, err := NotifyOnComment(db, c)
		assert.Nil(t, err)
		return n
	}

	// 1. 游客在文章下发顶级评论 -> 通知作者
	top, err := AddComment(db, guest.ID, TYPE_ARTICLE, article.ID, "顶级评论", true)
	assert.Nil(t, err)
	assert.NotNil(t, notify(top))
	assert.Equal(t, int64(1), countFor(author.ID))

	// 2. 作者回复游客 -> 通知游客
	reply, err := ReplyComment(db, author.ID, guest.ID, top.ID, "多谢", true)
	assert.Nil(t, err)
	assert.NotNil(t, notify(reply))
	assert.Equal(t, int64(1), countFor(guest.ID))

	// 3. 作者评论自己的文章 -> 不通知
	own, err := AddComment(db, author.ID, TYPE_ARTICLE, article.ID, "自己补充", true)
	assert.Nil(t, err)
	assert.Nil(t, notify(own))
	assert.Equal(t, int64(1), countFor(author.ID), "自己评论自己的文章不该产生通知")

	// 4. 自己回复自己 -> 不通知
	selfReply, err := ReplyComment(db, guest.ID, guest.ID, top.ID, "补充一句", true)
	assert.Nil(t, err)
	assert.Nil(t, notify(selfReply))
	assert.Equal(t, int64(1), countFor(guest.ID), "自己回复自己不该产生通知")

	// 5. 待审核的评论先不通知
	pending, err := AddComment(db, guest.ID, TYPE_ARTICLE, article.ID, "待审核", false)
	assert.Nil(t, err)
	assert.Nil(t, notify(pending))
	assert.Equal(t, int64(1), countFor(author.ID))

	// 6. 友链页的评论没有跳转目标, 不通知
	linkComment, err := AddComment(db, guest.ID, TYPE_LINK, 0, "申请友链", true)
	assert.Nil(t, err)
	assert.Nil(t, notify(linkComment))
	assert.Equal(t, int64(1), countFor(author.ID))

	// nil 不能 panic
	assert.Nil(t, notify(nil))
}

// 邮件提醒要实时查收件人邮箱、昵称和文章标题, 不能依赖通知里存的快照
func TestGetNotifyEmailTarget(t *testing.T) {
	db := newModelDB(t)
	receiver := UserAuth{
		Username: "receiver", Password: "x",
		UserInfo: &UserInfo{Nickname: "接收者", Avatar: "a.png", Email: "receiver@example.com"},
	}
	assert.Nil(t, db.Create(&receiver).Error)
	commenter := seedNotifyUser(t, db, "评论者")
	article := seedArticle(t, db, Article{Title: "被评论的文章", Status: STATUS_PUBLIC, UserId: receiver.ID})

	// Type 必须带上: 说说通知的 ArticleId 是说说 id, 只有文章类才查标题
	target, err := GetNotifyEmailTarget(db, &Notification{
		UserId: receiver.ID, FromUserId: commenter.ID, ArticleId: article.ID, Type: NOTIFY_ARTICLE_COMMENT,
	})
	assert.Nil(t, err)
	assert.NotNil(t, target)
	assert.Equal(t, "receiver@example.com", target.Email)
	assert.Equal(t, "接收者", target.Nickname)
	assert.Equal(t, "评论者", target.Commenter)
	assert.Equal(t, "被评论的文章", target.ArticleTitle)

	// 没填邮箱的账号查出来是空串, 调用方据此跳过发送
	noEmail := seedNotifyUser(t, db, "no-email")
	target, err = GetNotifyEmailTarget(db, &Notification{
		UserId: noEmail.ID, FromUserId: commenter.ID, ArticleId: article.ID, Type: NOTIFY_ARTICLE_COMMENT,
	})
	assert.Nil(t, err)
	assert.Equal(t, "", target.Email)

	// nil 通知不 panic
	target, err = GetNotifyEmailTarget(db, nil)
	assert.Nil(t, err)
	assert.Nil(t, target)
}

// 审核通过时补发通知: 只挑真正 false -> true 的, 重复点"通过"不该重复通知
func TestReviewCommentsApproved(t *testing.T) {
	db := newModelDB(t)
	author := seedNotifyUser(t, db, "author")
	guest := seedNotifyUser(t, db, "guest")
	article := seedArticle(t, db, Article{Title: "文章", Status: STATUS_PUBLIC, UserId: author.ID})

	pending, err := AddComment(db, guest.ID, TYPE_ARTICLE, article.ID, "待审核的评论", false)
	assert.Nil(t, err)
	already, err := AddComment(db, guest.ID, TYPE_ARTICLE, article.ID, "已经过审的评论", true)
	assert.Nil(t, err)

	rows, approved, err := ReviewComments(db, []int{pending.ID, already.ID}, true)
	assert.Nil(t, err)
	// rows 现在是「真正从待审核翻成通过」的条数, 已经通过的那条不重复计入
	assert.Equal(t, int64(1), rows)
	assert.Len(t, approved, 1, "只有原本待审核的那条需要补发通知")
	assert.Equal(t, pending.ID, approved[0].ID)
	assert.True(t, approved[0].IsReview, "查出来时是 false, 要补成新状态, 否则 NotifyOnComment 会跳过")

	// 再点一次通过, 不该再返回任何需要通知的评论
	_, approved, err = ReviewComments(db, []int{pending.ID, already.ID}, true)
	assert.Nil(t, err)
	assert.Empty(t, approved)

	// 取消审核不产生通知
	_, approved, err = ReviewComments(db, []int{pending.ID}, false)
	assert.Nil(t, err)
	assert.Empty(t, approved)

	// 空 id 列表不发 SQL
	rows, approved, err = ReviewComments(db, nil, true)
	assert.Nil(t, err)
	assert.Zero(t, rows)
	assert.Empty(t, approved)
}

// 说说评论也要通知: 顶级评论通知说说作者, 回复通知被回复者
func TestNotifyOnTalkComment(t *testing.T) {
	db := newModelDB(t)
	talker := seedNotifyUser(t, db, "talker")
	guest := seedNotifyUser(t, db, "guest")
	talk, err := SaveOrUpdateTalk(db, 0, talker.ID, "今天天气不错", STATUS_PUBLIC, false)
	assert.Nil(t, err)

	top, err := AddComment(db, guest.ID, TYPE_TALK, talk.ID, "沙发", true)
	assert.Nil(t, err)
	n, err := NotifyOnComment(db, top)
	assert.Nil(t, err)
	assert.NotNil(t, n)
	assert.Equal(t, talker.ID, n.UserId)
	assert.Equal(t, NOTIFY_TALK_COMMENT, n.Type)
	assert.Equal(t, talk.ID, n.ArticleId)

	reply, err := ReplyComment(db, talker.ID, guest.ID, top.ID, "谢谢", true)
	assert.Nil(t, err)
	n, err = NotifyOnComment(db, reply)
	assert.Nil(t, err)
	assert.NotNil(t, n)
	assert.Equal(t, guest.ID, n.UserId)
	assert.Equal(t, NOTIFY_TALK_REPLY, n.Type)

	// 待审核的说说评论同样先不通知
	pending, err := AddComment(db, guest.ID, TYPE_TALK, talk.ID, "待审核", false)
	assert.Nil(t, err)
	n, err = NotifyOnComment(db, pending)
	assert.Nil(t, err)
	assert.Nil(t, n)
}

// 说说通知的 article_id 是说说 id, 不能拿去 join 文章: 同号的文章会串出标题
func TestNotificationListDoesNotJoinArticleForTalk(t *testing.T) {
	db := newModelDB(t)
	talker := seedNotifyUser(t, db, "talker")
	article := seedArticle(t, db, Article{Title: "文章标题", Status: STATUS_PUBLIC, UserId: talker.ID})
	talk, err := SaveOrUpdateTalk(db, 0, talker.ID, "说说内容", STATUS_PUBLIC, false)
	assert.Nil(t, err)
	// 两张表各自从 1 开始, id 撞上正是要防的情况
	assert.Equal(t, article.ID, talk.ID)

	n := Notification{UserId: talker.ID, Type: NOTIFY_TALK_COMMENT, ArticleId: talk.ID, Content: "评论了说说"}
	assert.Nil(t, AddNotification(db, &n))

	list, _, err := GetNotificationList(db, talker.ID, 1, 10, nil, "")
	assert.Nil(t, err)
	assert.Len(t, list, 1)
	assert.Empty(t, list[0].ArticleTitle, "说说通知不能显示成同号文章的标题")

	// 文章通知照常带标题
	n2 := Notification{UserId: talker.ID, Type: NOTIFY_ARTICLE_COMMENT, ArticleId: article.ID, Content: "评论了文章"}
	assert.Nil(t, AddNotification(db, &n2))
	list, _, err = GetNotificationList(db, talker.ID, 1, 10, nil, "")
	assert.Nil(t, err)
	assert.Equal(t, "文章标题", list[0].ArticleTitle)

	// 邮件目标的标题同理
	target, err := GetNotifyEmailTarget(db, &n)
	assert.Nil(t, err)
	assert.Empty(t, target.ArticleTitle)
}

// 评论被退回待审后又通过, 同一条评论不能再发第二条通知
func TestNotifyOnCommentDedup(t *testing.T) {
	db := newModelDB(t)
	author := seedNotifyUser(t, db, "author")
	guest := seedNotifyUser(t, db, "guest")
	article := seedArticle(t, db, Article{Title: "文章", Status: STATUS_PUBLIC, UserId: author.ID})

	comment, err := AddComment(db, guest.ID, TYPE_ARTICLE, article.ID, "评论", true)
	assert.Nil(t, err)

	first, err := NotifyOnComment(db, comment)
	assert.Nil(t, err)
	assert.NotNil(t, first)
	count, err := GetUnreadNotificationCount(db, author.ID)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), count)

	// 取消审核再重新通过: 迁移路径会再调一次 NotifyOnComment
	again, err := NotifyOnComment(db, comment)
	assert.Nil(t, err)
	assert.Nil(t, again, "同一条评论不重复通知")
	count, err = GetUnreadNotificationCount(db, author.ID)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), count)

	// 新评论有自己的 id, 正常通知
	next, err := AddComment(db, guest.ID, TYPE_ARTICLE, article.ID, "另一条", true)
	assert.Nil(t, err)
	n, err := NotifyOnComment(db, next)
	assert.Nil(t, err)
	assert.NotNil(t, n)
	count, err = GetUnreadNotificationCount(db, author.ID)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), count)
}
