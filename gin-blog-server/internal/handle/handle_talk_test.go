package handle

import (
	"net/http"
	"strings"
	"testing"

	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// 后台说说: 新增 / 编辑 / 列表筛选 / 详情
func TestTalkSaveOrUpdateAndList(t *testing.T) {
	env := newTestEnv(t)
	author := env.loginAs(9, "blogger")
	assert.Nil(t, env.db.Create(&model.UserAuth{
		Model: model.Model{ID: author.ID}, Username: "blogger", Password: "x",
		UserInfo: &model.UserInfo{Nickname: "博主"},
	}).Error)

	api := &Talk{}
	env.engine.POST("/talk", api.SaveOrUpdate)
	env.engine.GET("/talk/list", api.GetList)
	env.engine.GET("/talk/:id", api.GetDetail)

	// 新增: status 不传按公开处理, 发布者取登录用户
	resp := env.do(t, http.MethodPost, "/talk", map[string]any{"content": "第一条说说"})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var talk model.Talk
	decodeData(t, resp.Data, &talk)
	assert.Equal(t, author.ID, talk.UserId, "发布者取当前登录用户, 不信前端传的")
	assert.Equal(t, model.STATUS_PUBLIC, talk.Status)

	// 内容必填
	resp = env.do(t, http.MethodPost, "/talk", map[string]any{"content": ""})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// status 只接受 1/2
	resp = env.do(t, http.MethodPost, "/talk", map[string]any{"content": "x", "status": 9})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 编辑: 改内容 + 置顶
	resp = env.do(t, http.MethodPost, "/talk", map[string]any{
		"id": talk.ID, "content": "改过的说说", "status": model.STATUS_SECRET, "is_top": true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	resp = env.do(t, http.MethodGet, "/talk/"+itoa(talk.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &talk)
	assert.Equal(t, "改过的说说", talk.Content)
	assert.True(t, talk.IsTop)
	assert.Equal(t, model.STATUS_SECRET, talk.Status, "私密的在后台也要能查到")

	// 列表按状态筛选
	resp = env.do(t, http.MethodGet, "/talk/list?page_num=1&page_size=10&status=1", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var page PageResult[model.Talk]
	decodeData(t, resp.Data, &page)
	assert.Zero(t, page.Total, "唯一一条已经改成私密了")

	resp = env.do(t, http.MethodGet, "/talk/list?page_num=1&page_size=10&status=2", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	require.Len(t, page.List, 1)
	assert.Equal(t, "博主", page.List[0].User.UserInfo.Nickname)
}

// 未登录不能发说说(后台路由上还有 JWTAuth, 这里是 handler 自己的兜底)
func TestTalkSaveRequiresLogin(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/talk", (&Talk{}).SaveOrUpdate)

	resp := env.do(t, http.MethodPost, "/talk", map[string]any{"content": "匿名说说"})
	assert.Equal(t, g.ErrTokenNotExist.Code(), resp.Code)
}

// 说说内容超长要返回可读的提示, 而不是等 MySQL 抛「数据库错误」
func TestTalkSaveRejectsTooLongContent(t *testing.T) {
	env := newTestEnv(t)
	env.loginAs(9, "blogger")
	env.engine.POST("/talk", (&Talk{}).SaveOrUpdate)

	ok := env.do(t, http.MethodPost, "/talk", map[string]any{"content": strings.Repeat("字", talkContentMax)})
	assert.Equal(t, g.SUCCESS, ok.Code)

	tooLongResp := env.do(t, http.MethodPost, "/talk", map[string]any{"content": strings.Repeat("字", talkContentMax+1)})
	assert.Equal(t, g.ErrRequest.Code(), tooLongResp.Code)

	var count int64
	assert.Nil(t, env.db.Model(&model.Talk{}).Count(&count).Error)
	assert.Equal(t, int64(1), count, "超长的说说不能入库")
}

// 删除说说要把它的评论一起带走
func TestTalkDelete(t *testing.T) {
	env := newTestEnv(t)
	env.loginAs(9, "blogger")
	env.engine.DELETE("/talk", (&Talk{}).Delete)

	talk, err := model.SaveOrUpdateTalk(env.db, 0, 9, "要删的", model.STATUS_PUBLIC, false)
	assert.Nil(t, err)
	comment, err := model.AddComment(env.db, 9, model.TYPE_TALK, talk.ID, "评论", true)
	assert.Nil(t, err)
	// 评论被人点过赞: 删说说后这俩 Redis 记录都得清掉, 否则新评论复用 id 会继承旧数据
	env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(comment.ID), 3)
	likeKey := g.COMMENT_USER_LIKE_SET + "9"
	env.rdb.SAdd(rctx, likeKey, itoa(comment.ID))
	assert.Nil(t, model.SaveCounterSnapshots(env.db, []model.CounterSnapshot{
		{Key: likeKey, Member: itoa(comment.ID), Count: 1},
	}))

	resp := env.do(t, http.MethodDelete, "/talk", []int{talk.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var count int64
	assert.Nil(t, env.db.Model(&model.Comment{}).
		Where("type = ? AND topic_id = ?", model.TYPE_TALK, talk.ID).Count(&count).Error)
	assert.Zero(t, count, "说说下的评论要一起删掉")
	assert.False(t, env.rdb.HExists(rctx, g.COMMENT_LIKE_COUNT, itoa(comment.ID)).Val(), "点赞计数要清掉")
	assert.False(t, env.rdb.SIsMember(rctx, likeKey, itoa(comment.ID)).Val(), "用户点赞记录要清掉")
	// 备份表里的集合成员也要清: Redis 丢过一次不会再把这条评论补回点赞集合
	snaps, err := model.GetCounterSnapshots(env.db, likeKey)
	assert.Nil(t, err)
	assert.Empty(t, snaps, "用户点赞集合的备份要一起清掉")
}

// 前台: 只给公开的, 带评论数; 私密的详情当作不存在
func TestFrontTalk(t *testing.T) {
	env := newTestEnv(t)
	front := &Front{}
	env.engine.GET("/front/talk/list", front.GetTalkList)
	env.engine.GET("/front/talk/:id", front.GetTalk)

	user := model.UserAuth{Username: "blogger", Password: "x", UserInfo: &model.UserInfo{Nickname: "博主", Avatar: "a.png"}}
	assert.Nil(t, env.db.Create(&user).Error)

	pub, err := model.SaveOrUpdateTalk(env.db, 0, user.ID, "公开的", model.STATUS_PUBLIC, false)
	assert.Nil(t, err)
	secret, err := model.SaveOrUpdateTalk(env.db, 0, user.ID, "私密的", model.STATUS_SECRET, false)
	assert.Nil(t, err)
	top, err := model.SaveOrUpdateTalk(env.db, 0, user.ID, "置顶的", model.STATUS_PUBLIC, true)
	assert.Nil(t, err)

	comment, err := model.AddComment(env.db, user.ID, model.TYPE_TALK, pub.ID, "已审核", true)
	assert.Nil(t, err)
	_, err = model.AddComment(env.db, user.ID, model.TYPE_TALK, pub.ID, "待审核", false)
	assert.Nil(t, err)
	// 接口返回的评论数和评论区一致, 只数顶级评论
	_, err = model.ReplyComment(env.db, user.ID, user.ID, comment.ID, "回复", true)
	assert.Nil(t, err)

	resp := env.do(t, http.MethodGet, "/front/talk/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var page PageResult[model.TalkVO]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(2), page.Total, "私密的不出现在前台")
	require.Len(t, page.List, 2)
	assert.Equal(t, top.ID, page.List[0].ID, "置顶排最前")
	assert.Equal(t, "博主", page.List[0].Nickname)
	assert.Equal(t, "a.png", page.List[0].Avatar)
	assert.Equal(t, int64(1), page.List[1].CommentCount, "只算已审核的顶级评论")

	// 详情
	resp = env.do(t, http.MethodGet, "/front/talk/"+itoa(pub.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var vo model.TalkVO
	decodeData(t, resp.Data, &vo)
	assert.Equal(t, "公开的", vo.Content)
	assert.Equal(t, int64(1), vo.CommentCount)

	// 私密的前台取不到
	resp = env.do(t, http.MethodGet, "/front/talk/"+itoa(secret.ID), nil)
	assert.Equal(t, g.ErrResourceNotExist.Code(), resp.Code)

	// 非法 id
	resp = env.do(t, http.MethodGet, "/front/talk/abc", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

// 删除说说会连带删除它的评论: 评论的点赞计数和备份表里的行都要一起清,
// 否则 Redis 清空后 RestoreCounters 会把已删评论的点赞补回来, id 复用后
// 新评论直接继承旧数据
func TestTalkDeleteCleansCommentCounters(t *testing.T) {
	env := newTestEnv(t)
	api := &Talk{}
	env.engine.DELETE("/talk", api.Delete)

	user := createUser(t, env, "member", "成员", "123456")
	talk, err := model.SaveOrUpdateTalk(env.db, 0, user.ID, "带评论的说说", model.STATUS_PUBLIC, false)
	assert.Nil(t, err)
	comment, err := model.AddComment(env.db, user.ID, model.TYPE_TALK, talk.ID, "评论", true)
	assert.Nil(t, err)

	env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(comment.ID), 2)
	likeKey := g.COMMENT_USER_LIKE_SET + itoa(user.ID)
	assert.Nil(t, model.SaveCounterSnapshots(env.db, []model.CounterSnapshot{
		{Key: g.COMMENT_LIKE_COUNT, Member: itoa(comment.ID)},
		{Key: likeKey, Member: itoa(comment.ID), Count: 1},
	}))

	resp := env.do(t, http.MethodDelete, "/talk", []int{talk.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	assert.False(t, env.rdb.HExists(rctx, g.COMMENT_LIKE_COUNT, itoa(comment.ID)).Val())
	snaps, err := model.GetCounterSnapshots(env.db, g.COMMENT_LIKE_COUNT)
	assert.Nil(t, err)
	assert.Empty(t, snaps, "备份表里的已删评论点赞也要清掉")
	setSnaps, err := model.GetCounterSnapshots(env.db, likeKey)
	assert.Nil(t, err)
	assert.Empty(t, setSnaps, "用户点赞集合的备份也要清掉")
}

// 编辑说说时省略 status 不能把私密说说悄悄改成公开
func TestTalkEditWithoutStatusKeepsVisibility(t *testing.T) {
	env := newTestEnv(t)
	env.loginAs(9, "blogger")
	env.engine.POST("/talk", (&Talk{}).SaveOrUpdate)

	secret, err := model.SaveOrUpdateTalk(env.db, 0, 9, "私密的", model.STATUS_SECRET, false)
	assert.Nil(t, err)

	resp := env.do(t, http.MethodPost, "/talk", map[string]any{
		"id":      secret.ID,
		"content": "改个错别字",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var got model.Talk
	assert.Nil(t, env.db.First(&got, secret.ID).Error)
	assert.Equal(t, model.STATUS_SECRET, got.Status, "没传 status 应沿用原状态")
	assert.Equal(t, "改个错别字", got.Content)
}
