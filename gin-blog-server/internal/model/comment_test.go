package model

import (
	"strconv"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// test associate create
func TestAssociateCreate(t *testing.T) {
	db, _ := gorm.Open(sqlite.Open("file::memory:"), &gorm.Config{})
	MakeMigrate(db)

	userAuth := UserAuth{
		Username: "test",
		Password: "test",
		UserInfo: &UserInfo{
			Nickname: "test",
		},
	}

	db.Create(&userAuth)
	assert.Equal(t, 1, userAuth.ID)
	assert.Equal(t, userAuth.UserInfo.ID, userAuth.UserInfoId)
	assert.Equal(t, "test", userAuth.Username)
}

func TestGetCommentList(t *testing.T) {
	db, _ := gorm.Open(sqlite.Open("file::memory:"), &gorm.Config{})
	MakeMigrate(db)

	user := UserAuth{
		Username: "username",
		Password: "123456",
		UserInfo: &UserInfo{
			Nickname: "nickname",
		},
	}
	db.Create(&user)

	article := Article{Title: "title", Content: "content"}
	db.Create(&article)

	comment, _ := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "content", true)
	_, _ = ReplyComment(db, user.ID, user.ID, comment.ID, "reply_content", true)

	data, total, err := GetCommentList(db, 1, 10, TYPE_ARTICLE, nil, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, 2, int(total))
	assert.Equal(t, "reply_content", data[0].Content)
	assert.Equal(t, "content", data[1].Content)

	v1 := data[0]
	assert.Equal(t, "reply_content", v1.Content)
	assert.Equal(t, "username", v1.User.Username)               // preload userAuth
	assert.Equal(t, "nickname", v1.User.UserInfo.Nickname)      // preload userAuth.userInfo
	assert.Equal(t, "username", v1.ReplyUser.Username)          // preload replyUser
	assert.Equal(t, "nickname", v1.ReplyUser.UserInfo.Nickname) // preload replyUser.userInfo
	assert.Equal(t, "title", v1.Article.Title)                  // preload article
	assert.Equal(t, "", v1.Article.Content)                     // 列表不查正文
}

// 后台按昵称过滤评论: 昵称是模糊匹配, 同名/近似昵称的多个账号的评论都要出来;
// 输入里的 % _ 是普通字符, 不能当通配符
func TestGetCommentListFilterByNickname(t *testing.T) {
	db := newModelDB(t)

	alice := UserAuth{Username: "alice", Password: "x", UserInfo: &UserInfo{Nickname: "小明"}}
	bob := UserAuth{Username: "bob", Password: "x", UserInfo: &UserInfo{Nickname: "小明明"}}
	carol := UserAuth{Username: "carol", Password: "x", UserInfo: &UserInfo{Nickname: "100%好评"}}
	dave := UserAuth{Username: "dave", Password: "x", UserInfo: &UserInfo{Nickname: "dave"}}
	for _, u := range []*UserAuth{&alice, &bob, &carol, &dave} {
		assert.Nil(t, db.Create(u).Error)
	}

	article := Article{Title: "文章"}
	assert.Nil(t, db.Create(&article).Error)
	for _, uid := range []int{alice.ID, bob.ID, carol.ID, dave.ID} {
		_, err := AddComment(db, uid, TYPE_ARTICLE, article.ID, "评论", true)
		assert.Nil(t, err)
	}

	// 子串匹配, 两个「小明」都要
	data, total, err := GetCommentList(db, 1, 10, 0, nil, "小明", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, 2, int(total))
	assert.Len(t, data, 2)

	// % 是普通字符: 只命中昵称里真的带「100%」的那个
	_, total, err = GetCommentList(db, 1, 10, 0, nil, "100%", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, 1, int(total))
}

// 后台按文章标题过滤评论: 只留这篇文章的评论, 说说评论 topic_id 撞号也不能混进来
func TestGetCommentListFilterByArticleTitle(t *testing.T) {
	db := newModelDB(t)

	alice := UserAuth{Username: "alice", Password: "x", UserInfo: &UserInfo{Nickname: "小明"}}
	bob := UserAuth{Username: "bob", Password: "x", UserInfo: &UserInfo{Nickname: "小红"}}
	for _, u := range []*UserAuth{&alice, &bob} {
		assert.Nil(t, db.Create(u).Error)
	}
	goArticle := Article{Title: "Go 并发实战"}
	vueArticle := Article{Title: "Vue 组件设计"}
	for _, a := range []*Article{&goArticle, &vueArticle} {
		assert.Nil(t, db.Create(a).Error)
	}

	_, err := AddComment(db, alice.ID, TYPE_ARTICLE, goArticle.ID, "来自小明的文章评论", true)
	assert.Nil(t, err)
	_, err = AddComment(db, bob.ID, TYPE_ARTICLE, goArticle.ID, "来自小红的文章评论", true)
	assert.Nil(t, err)
	_, err = AddComment(db, alice.ID, TYPE_ARTICLE, vueArticle.ID, "Vue 文章评论", true)
	assert.Nil(t, err)
	// 说说 id 恰好和 Go 文章相同: topic_id 一样, 但不是文章评论
	_, err = AddComment(db, alice.ID, TYPE_TALK, goArticle.ID, "说说评论", true)
	assert.Nil(t, err)

	for _, tc := range []struct {
		nickname     string
		articleTitle string
		wantTotal    int
		wantContent  string
	}{
		{"", "并发", 2, ""},
		{"", "Vue", 1, "Vue 文章评论"},
		{"", "不存在的文章", 0, ""},
		{"小明", "并发", 1, "来自小明的文章评论"},
		{"小明", "Vue", 1, "Vue 文章评论"},
		{"小红", "Vue", 0, ""},
	} {
		data, total, err := GetCommentList(db, 1, 10, 0, nil, tc.nickname, tc.articleTitle, time.Time{}, time.Time{})
		assert.Nil(t, err)
		assert.Equal(t, tc.wantTotal, int(total), "昵称 %q 文章 %q", tc.nickname, tc.articleTitle)
		if tc.wantContent != "" {
			assert.Equal(t, tc.wantContent, data[0].Content)
		}
	}
}

// 后台评论列表按评论时间过滤: 起止都含当天, dateTo 是次日零点
func TestGetCommentListDateRange(t *testing.T) {
	db := newModelDB(t)
	user := UserAuth{Username: "u", Password: "x", UserInfo: &UserInfo{Nickname: "n"}}
	assert.Nil(t, db.Create(&user).Error)
	article := Article{Title: "文章"}
	assert.Nil(t, db.Create(&article).Error)
	at := func(day int) time.Time { return time.Date(2026, 3, day, 12, 0, 0, 0, time.Local) }

	var contents []string
	for _, day := range []int{1, 5, 10} {
		c, err := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "评论"+strconv.Itoa(day), true)
		assert.Nil(t, err)
		assert.Nil(t, db.Model(c).UpdateColumn("created_at", at(day)).Error)
		contents = append(contents, c.Content)
	}

	// 3-01 到 3-10: 三条都在区间内; 只给起始 / 只给截止各截掉一边
	_, total, err := GetCommentList(db, 1, 10, 0, nil, "", "", at(1), at(11))
	assert.Nil(t, err)
	assert.Equal(t, int64(3), total)
	_, total, err = GetCommentList(db, 1, 10, 0, nil, "", "", at(6), time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	_, total, err = GetCommentList(db, 1, 10, 0, nil, "", "", time.Time{}, at(6))
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
}

// 说说评论的 topic_id 是说说 id, 不能被挂上同 id 的文章
func TestGetCommentListTalkHasNoArticle(t *testing.T) {
	db := newModelDB(t)

	user := UserAuth{Username: "u", Password: "123456", UserInfo: &UserInfo{Nickname: "n"}}
	assert.Nil(t, db.Create(&user).Error)
	article := Article{Title: "不相干的文章"}
	assert.Nil(t, db.Create(&article).Error)

	_, err := AddComment(db, user.ID, TYPE_TALK, article.ID, "说说评论", true)
	assert.Nil(t, err)

	data, total, err := GetCommentList(db, 1, 10, 0, nil, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, 1, int(total))
	assert.Nil(t, data[0].Article)
}

// 前台评论列表: 顶级评论分页生效, 回复一次查回并按父评论分组
func TestGetCommentVOList(t *testing.T) {
	db := newModelDB(t)

	user := UserAuth{Username: "username", Password: "123456", UserInfo: &UserInfo{Nickname: "nickname"}}
	assert.Nil(t, db.Create(&user).Error)
	article := Article{Title: "title", Status: STATUS_PUBLIC}
	assert.Nil(t, db.Create(&article).Error)
	other := Article{Title: "other"}
	assert.Nil(t, db.Create(&other).Error)

	// 3 条顶级评论, 其中第一条有 2 条回复
	first, err := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "第一条", true)
	assert.Nil(t, err)
	_, err = AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "第二条", true)
	assert.Nil(t, err)
	_, err = AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "第三条", true)
	assert.Nil(t, err)
	_, err = ReplyComment(db, user.ID, user.ID, first.ID, "回复一", true)
	assert.Nil(t, err)
	_, err = ReplyComment(db, user.ID, user.ID, first.ID, "回复二", true)
	assert.Nil(t, err)
	// 其他文章的评论不能混进来
	_, err = AddComment(db, user.ID, TYPE_ARTICLE, other.ID, "别人的", true)
	assert.Nil(t, err)

	// 分页只返回 2 条顶级评论, total 是顶级评论总数(不含回复)
	data, total, err := GetCommentVOList(db, 1, 2, article.ID, TYPE_ARTICLE)
	assert.Nil(t, err)
	assert.Equal(t, int64(3), total)
	assert.Len(t, data, 2, "分页参数要生效")
	assert.Equal(t, "第三条", data[0].Content, "按 id 倒序")

	// 第二页
	data, _, err = GetCommentVOList(db, 2, 2, article.ID, TYPE_ARTICLE)
	assert.Nil(t, err)
	assert.Len(t, data, 1)
	assert.Equal(t, "第一条", data[0].Content)
	assert.Equal(t, 2, data[0].ReplyCount)
	assert.Len(t, data[0].ReplyList, 2)
	assert.Equal(t, "回复二", data[0].ReplyList[0].Content, "回复也按 id 倒序")
	assert.Equal(t, "nickname", data[0].ReplyList[0].User.UserInfo.Nickname, "回复要预加载用户")

	// 没有回复的评论给空数组而不是 nil, 前端可以直接遍历
	data, _, err = GetCommentVOList(db, 1, 1, article.ID, TYPE_ARTICLE)
	assert.Nil(t, err)
	assert.NotNil(t, data[0].ReplyList)
	assert.Empty(t, data[0].ReplyList)
}

// 博主标记: 文章作者自己的评论和回复要标出来, 游客的不标
// 回复很多时只带最新几条预览, 回复总数仍是真实数量; 未审核的回复不计入
func TestGetCommentVOListReplyPreview(t *testing.T) {
	db := newModelDB(t)
	user := UserAuth{Username: "username", Password: "123456", UserInfo: &UserInfo{Nickname: "nickname"}}
	assert.Nil(t, db.Create(&user).Error)
	article := Article{Title: "title", Status: STATUS_PUBLIC}
	assert.Nil(t, db.Create(&article).Error)

	hot, err := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "热门", true)
	assert.Nil(t, err)
	quiet, err := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "冷门", true)
	assert.Nil(t, err)
	for i := 1; i <= 8; i++ {
		_, err = ReplyComment(db, user.ID, user.ID, hot.ID, "热门回复"+strconv.Itoa(i), true)
		assert.Nil(t, err)
	}
	_, err = ReplyComment(db, user.ID, user.ID, hot.ID, "待审核", false)
	assert.Nil(t, err)
	_, err = ReplyComment(db, user.ID, user.ID, quiet.ID, "冷门回复", true)
	assert.Nil(t, err)

	data, _, err := GetCommentVOList(db, 1, 10, article.ID, TYPE_ARTICLE)
	assert.Nil(t, err)
	assert.Len(t, data, 2)
	byContent := map[string]CommentVO{data[0].Content: data[0], data[1].Content: data[1]}

	h := byContent["热门"]
	assert.Equal(t, 8, h.ReplyCount, "回复总数是全部已审核回复")
	assert.Len(t, h.ReplyList, CommentReplyPreview)
	assert.Equal(t, "热门回复8", h.ReplyList[0].Content, "预览是最新的几条")
	assert.Equal(t, "热门回复6", h.ReplyList[2].Content)
	assert.Equal(t, "nickname", h.ReplyList[0].User.UserInfo.Nickname, "预览也要预加载用户")

	q := byContent["冷门"]
	assert.Equal(t, 1, q.ReplyCount, "别的评论的回复不能挤占名额")
	assert.Len(t, q.ReplyList, 1)
}

func TestGetCommentVOListMarksBlogger(t *testing.T) {
	db := newModelDB(t)

	author := UserAuth{Username: "author", Password: "123456", UserInfo: &UserInfo{Nickname: "博主"}}
	guest := UserAuth{Username: "guest", Password: "123456", UserInfo: &UserInfo{Nickname: "游客"}}
	assert.Nil(t, db.Create(&author).Error)
	assert.Nil(t, db.Create(&guest).Error)
	article := Article{Title: "title", UserId: author.ID, Status: STATUS_PUBLIC}
	assert.Nil(t, db.Create(&article).Error)

	root, err := AddComment(db, guest.ID, TYPE_ARTICLE, article.ID, "游客的评论", true)
	assert.Nil(t, err)
	_, err = ReplyComment(db, author.ID, guest.ID, root.ID, "博主的回复", true)
	assert.Nil(t, err)

	data, _, err := GetCommentVOList(db, 1, 10, article.ID, TYPE_ARTICLE)
	assert.Nil(t, err)
	assert.Len(t, data, 1)
	assert.False(t, data[0].IsBlogger)
	assert.Len(t, data[0].ReplyList, 1)
	assert.True(t, data[0].ReplyList[0].IsBlogger)

	// 单独展开回复时也要带标记
	replies, err := GetCommentReplyList(db, root.ID, 1, 10)
	assert.Nil(t, err)
	assert.Len(t, replies, 1)
	assert.True(t, replies[0].IsBlogger)
}

// 回归: 前台回复只 Preload 了 User, 拿不到被回复者, 那句 "@某人" 只能显示回复者自己
func TestGetCommentRepliesPreloadReplyUser(t *testing.T) {
	db := newModelDB(t)

	guest := UserAuth{Username: "guest", Password: "123456", UserInfo: &UserInfo{Nickname: "guest"}}
	assert.Nil(t, db.Create(&guest).Error)
	admin := UserAuth{Username: "admin", Password: "123456", UserInfo: &UserInfo{Nickname: "admin"}}
	assert.Nil(t, db.Create(&admin).Error)
	article := Article{Title: "title", Status: STATUS_PUBLIC}
	assert.Nil(t, db.Create(&article).Error)

	// guest 发评论, admin 回复 guest
	root, err := AddComment(db, guest.ID, TYPE_ARTICLE, article.ID, "guest 的评论", true)
	assert.Nil(t, err)
	_, err = ReplyComment(db, admin.ID, guest.ID, root.ID, "admin 的回复", true)
	assert.Nil(t, err)

	data, _, err := GetCommentVOList(db, 1, 10, article.ID, TYPE_ARTICLE)
	assert.Nil(t, err)
	assert.Len(t, data, 1)
	assert.Len(t, data[0].ReplyList, 1)
	reply := data[0].ReplyList[0]
	assert.Equal(t, "admin", reply.User.UserInfo.Nickname, "回复者")
	// 用 require: 没预加载时直接取 UserInfo 会 panic, 那样看不出是哪条断言挂的
	require.NotNil(t, reply.ReplyUser, "被回复者要预加载, 否则前台的 @ 名称只能退化成回复者自己")
	assert.Equal(t, "guest", reply.ReplyUser.UserInfo.Nickname, "被回复者")

	replies, err := GetCommentReplyList(db, root.ID, 1, 10)
	assert.Nil(t, err)
	assert.Len(t, replies, 1)
	require.NotNil(t, replies[0].ReplyUser)
	assert.Equal(t, "guest", replies[0].ReplyUser.UserInfo.Nickname)
}

// 未审核的评论和回复都不能出现在前台
func TestGetCommentVOListOnlyReviewed(t *testing.T) {
	db := newModelDB(t)

	user := UserAuth{Username: "username", Password: "123456", UserInfo: &UserInfo{Nickname: "nickname"}}
	assert.Nil(t, db.Create(&user).Error)
	article := Article{Title: "title", Status: STATUS_PUBLIC}
	assert.Nil(t, db.Create(&article).Error)

	reviewed, err := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "已审核", true)
	assert.Nil(t, err)
	_, err = AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "待审核", false)
	assert.Nil(t, err)
	_, err = ReplyComment(db, user.ID, user.ID, reviewed.ID, "已审核的回复", true)
	assert.Nil(t, err)
	_, err = ReplyComment(db, user.ID, user.ID, reviewed.ID, "待审核的回复", false)
	assert.Nil(t, err)

	data, total, err := GetCommentVOList(db, 1, 10, article.ID, TYPE_ARTICLE)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total, "total 不能把未审核的算进去")
	assert.Len(t, data, 1)
	assert.Equal(t, "已审核", data[0].Content)
	assert.Equal(t, 1, data[0].ReplyCount)
	assert.Len(t, data[0].ReplyList, 1)
	assert.Equal(t, "已审核的回复", data[0].ReplyList[0].Content)

	// 页头的评论数要和评论区分页的 total 同一口径: 只算顶级评论,
	// 回复算进「1 评论」以外的另一个数字会让同一页出现两个评论数
	count, err := GetArticleCommentCount(db, article.ID)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), count, "只算已审核的顶级评论, 不含回复")
	assert.Equal(t, total, count, "页头和评论区的评论数必须一致")

	// 单独分页拉回复时也要过滤
	replies, err := GetCommentReplyList(db, reviewed.ID, 1, 10)
	assert.Nil(t, err)
	assert.Len(t, replies, 1)
	assert.Equal(t, "已审核的回复", replies[0].Content)
}

// 通知定位: 顶级评论返回 parent_id=0; 回复给出父评论和它所在的回复页码
func TestLocateComment(t *testing.T) {
	db := newModelDB(t)

	user := UserAuth{Username: "locator", Password: "123456", UserInfo: &UserInfo{Nickname: "locator"}}
	assert.Nil(t, db.Create(&user).Error)
	article := Article{Title: "定位", Status: STATUS_PUBLIC}
	assert.Nil(t, db.Create(&article).Error)

	root, err := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "顶级", true)
	assert.Nil(t, err)

	replies := make([]*Comment, 0, 6)
	for i := 0; i < 6; i++ {
		reply, err := ReplyComment(db, user.ID, user.ID, root.ID, "回复", true)
		assert.Nil(t, err)
		replies = append(replies, reply)
	}

	// 顶级评论本身: parent_id 为 0, 前台按顶级评论页继续翻
	loc, err := LocateComment(db, root.ID, 5, 10)
	assert.Nil(t, err)
	assert.Equal(t, 0, loc.ParentId)
	assert.Equal(t, 1, loc.TopPageNum)

	// 最新一条回复在第 1 页; 最早一条前面有 5 条更新的, 落到第 2 页
	loc, err = LocateComment(db, replies[5].ID, 5, 10)
	assert.Nil(t, err)
	assert.Equal(t, root.ID, loc.ParentId)
	assert.Equal(t, 1, loc.PageNum)

	loc, err = LocateComment(db, replies[0].ID, 5, 10)
	assert.Nil(t, err)
	assert.Equal(t, root.ID, loc.ParentId)
	assert.Equal(t, 2, loc.PageNum)

	// 下面又盖了两层楼, 目标所在的顶级评论页跟着往后挪:
	// 前台直接拉 top_page_num 那一页, 不用逐页翻过去
	_, err = AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "更新的楼 1", true)
	assert.Nil(t, err)
	_, err = AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "更新的楼 2", true)
	assert.Nil(t, err)
	// 别的主题下的评论不能把页码算进来
	other := Article{Title: "别处", Status: STATUS_PUBLIC}
	assert.Nil(t, db.Create(&other).Error)
	_, err = AddComment(db, user.ID, TYPE_ARTICLE, other.ID, "别的文章", true)
	assert.Nil(t, err)

	loc, err = LocateComment(db, root.ID, 5, 10)
	assert.Nil(t, err)
	assert.Equal(t, 1, loc.TopPageNum, "两层的增量不足一页")
	loc, err = LocateComment(db, root.ID, 5, 2)
	assert.Nil(t, err)
	assert.Equal(t, 2, loc.TopPageNum, "每页 2 条时, 两层更新的楼把目标挤到第 2 页")

	// 未审核的回复前台看不见, 当作不存在
	hidden, err := ReplyComment(db, user.ID, user.ID, root.ID, "待审核", false)
	assert.Nil(t, err)
	_, err = LocateComment(db, hidden.ID, 5, 10)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

	_, err = LocateComment(db, 0, 5, 10)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

	// 文章转为私密后, 已有评论也不能再被定位
	assert.Nil(t, db.Model(&article).Update("status", STATUS_SECRET).Error)
	_, err = LocateComment(db, root.ID, 5, 10)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	assert.Nil(t, db.Model(&article).Update("status", STATUS_PUBLIC).Error)

	// 父评论待审时, 它下面已过审的回复同样不可见
	hiddenRoot, err := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "待审的楼", false)
	assert.Nil(t, err)
	visibleReply, err := ReplyComment(db, user.ID, user.ID, hiddenRoot.ID, "过审的回复", true)
	assert.Nil(t, err)
	_, err = LocateComment(db, visibleReply.ID, 5, 10)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	hiddenReplies, err := GetCommentReplyList(db, hiddenRoot.ID, 1, 10)
	assert.Nil(t, err)
	assert.Empty(t, hiddenReplies)
}

// 我的评论: 只取自己的文章评论, 排除私密 / 回收站文章、待审评论和别人的评论
func TestGetMyArticleCommentList(t *testing.T) {
	db := newModelDB(t)

	me := UserAuth{Username: "me", Password: "123456", UserInfo: &UserInfo{Nickname: "我"}}
	other := UserAuth{Username: "other", Password: "123456", UserInfo: &UserInfo{Nickname: "别人"}}
	assert.Nil(t, db.Create(&me).Error)
	assert.Nil(t, db.Create(&other).Error)

	pub := Article{Title: "公开文章", Status: STATUS_PUBLIC}
	secret := Article{Title: "私密文章", Status: STATUS_SECRET}
	deleted := Article{Title: "回收站文章", Status: STATUS_PUBLIC, IsDelete: true}
	assert.Nil(t, db.Create(&pub).Error)
	assert.Nil(t, db.Create(&secret).Error)
	assert.Nil(t, db.Create(&deleted).Error)

	first, err := AddComment(db, me.ID, TYPE_ARTICLE, pub.ID, "第一条", true)
	assert.Nil(t, err)
	reply, err := ReplyComment(db, me.ID, me.ID, first.ID, "我的回复", true)
	assert.Nil(t, err)
	_, err = AddComment(db, me.ID, TYPE_ARTICLE, pub.ID, "待审核的", false)
	assert.Nil(t, err)
	_, err = AddComment(db, me.ID, TYPE_ARTICLE, secret.ID, "私密文章下", true)
	assert.Nil(t, err)
	_, err = AddComment(db, me.ID, TYPE_ARTICLE, deleted.ID, "回收站下", true)
	assert.Nil(t, err)
	_, err = AddComment(db, other.ID, TYPE_ARTICLE, pub.ID, "别人的", true)
	assert.Nil(t, err)
	// 父评论待审时, 回复本身过审也不能出现在「我的评论」: 文章页和回复接口都读不到
	hiddenRoot, err := AddComment(db, other.ID, TYPE_ARTICLE, pub.ID, "待审的楼", false)
	assert.Nil(t, err)
	_, err = ReplyComment(db, me.ID, other.ID, hiddenRoot.ID, "待审楼下的回复", true)
	assert.Nil(t, err)

	list, total, err := GetMyArticleCommentList(db, me.ID, "", 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total, "只算自己的、公开文章下审核通过的评论和回复")
	assert.Len(t, list, 2)
	// id 倒序: 回复在后
	assert.Equal(t, reply.ID, list[0].ID)
	assert.Equal(t, first.ID, list[1].ID)
	assert.Equal(t, "公开文章", list[0].ArticleTitle)
	assert.Equal(t, first.ID, list[0].ParentId)
	assert.Equal(t, 0, list[1].ParentId)

	// 分页: 每页 1 条, 第 2 页是更早的顶级评论
	page2, total, err := GetMyArticleCommentList(db, me.ID, "", 2, 1)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.Len(t, page2, 1)
	assert.Equal(t, first.ID, page2[0].ID)

	// 按文章标题 / 评论内容搜索自己的评论, 别人的不命中
	for _, tc := range []struct {
		keyword string
		want    int
	}{
		{"公开", 2},
		{"回复", 1},
		{"第一条", 1},
		{"别人的", 0},
		{"不存在的词", 0},
	} {
		filtered, total, err := GetMyArticleCommentList(db, me.ID, tc.keyword, 1, 10)
		assert.Nil(t, err)
		assert.Equal(t, int64(tc.want), total, tc.keyword)
		if tc.want > 0 {
			assert.Len(t, filtered, tc.want)
		}
	}

	empty, total, err := GetMyArticleCommentList(db, other.ID, "", 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Len(t, empty, 1)
}

// 待审核的评论前台不可见, 不能作为回复目标: 否则会存下一条永远打不开的楼,
// 过审时还会给父评论作者发一条点不开的站内通知
func TestCheckReplyTargetRejectsPendingParent(t *testing.T) {
	db := newModelDB(t)
	user := UserAuth{Username: "u", Password: "123456", UserInfo: &UserInfo{Nickname: "u"}}
	assert.Nil(t, db.Create(&user).Error)
	article := Article{Title: "文章", Status: STATUS_PUBLIC}
	assert.Nil(t, db.Create(&article).Error)

	approved, err := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "过审的楼", true)
	assert.Nil(t, err)
	hidden, err := AddComment(db, user.ID, TYPE_ARTICLE, article.ID, "待审的楼", false)
	assert.Nil(t, err)

	assert.Nil(t, CheckReplyTarget(db, approved.ID, user.ID))
	assert.ErrorIs(t, CheckReplyTarget(db, hidden.ID, user.ID), ErrCommentTarget)
}
