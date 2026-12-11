package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func TestCommentAPI(t *testing.T) {
	env := newTestEnv(t)
	api := Comment{}
	env.engine.GET("/comment/list", api.GetList)
	env.engine.PUT("/comment/review", api.UpdateReview)
	env.engine.DELETE("/comment", api.Delete)

	// 评论列表会 Preload 用户和文章
	user := model.UserInfo{Nickname: "张三", Avatar: "a.png"}
	env.db.Create(&user)
	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	env.db.Create(&article)

	articleComment := model.Comment{
		UserId: user.ID, TopicId: article.ID,
		Content: "文章评论", Type: model.TYPE_ARTICLE,
	}
	linkComment := model.Comment{
		UserId:  user.ID,
		Content: "友链评论", Type: model.TYPE_LINK, IsReview: true,
	}
	env.db.Create(&articleComment)
	env.db.Create(&linkComment)

	var page PageResult[model.Comment]

	resp := env.do(t, http.MethodGet, "/comment/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(2), page.Total)

	// 按类型 / 审核状态过滤
	resp = env.do(t, http.MethodGet, "/comment/list?type="+itoa(model.TYPE_LINK), nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "友链评论", page.List[0].Content)

	resp = env.do(t, http.MethodGet, "/comment/list?is_review=false", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "文章评论", page.List[0].Content)

	// 按所属文章标题过滤: 只命中这篇文章的评论, 友链评论 topic_id 为空不受影响
	resp = env.do(t, http.MethodGet, "/comment/list?article_title="+url.QueryEscape("文章"), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "文章评论", page.List[0].Content)

	resp = env.do(t, http.MethodGet, "/comment/list?article_title="+url.QueryEscape("不存在"), nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)

	// 批量通过审核
	resp = env.do(t, http.MethodPut, "/comment/review", map[string]any{
		"ids": []int{articleComment.ID}, "is_review": true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(1), resp.Data)

	resp = env.do(t, http.MethodGet, "/comment/list?is_review=true", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(2), page.Total)

	// 批量删除
	resp = env.do(t, http.MethodDelete, "/comment", []int{articleComment.ID, linkComment.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(2), resp.Data)

	resp = env.do(t, http.MethodGet, "/comment/list", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)

	// 请求体不是 ID 数组
	resp = env.do(t, http.MethodDelete, "/comment", map[string]any{"ids": 1})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

// 删除评论要连带删掉它的回复, 并清掉 Redis 里的点赞数据,
// 否则回复变成查得到的孤儿数据, 新评论复用 id 还会继承旧计数
// 后台评论 / 留言按日期过滤: 起止都含当天, 非法格式报参数错误
func TestAdminReviewDateRange(t *testing.T) {
	env := newTestEnv(t)
	commentAPI, messageAPI := Comment{}, Message{}
	env.engine.GET("/comment/list", commentAPI.GetList)
	env.engine.GET("/message/list", messageAPI.GetList)

	at := func(day int) time.Time { return time.Date(2026, 3, day, 12, 0, 0, 0, time.Local) }
	user := model.UserInfo{Nickname: "张三"}
	assert.Nil(t, env.db.Create(&user).Error)
	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)
	for _, day := range []int{1, 5, 10} {
		c := model.Comment{UserId: user.ID, TopicId: article.ID, Content: "评论", Type: model.TYPE_ARTICLE, IsReview: true}
		assert.Nil(t, env.db.Create(&c).Error)
		assert.Nil(t, env.db.Model(&c).UpdateColumn("created_at", at(day)).Error)
		m := model.Message{Nickname: "张三", Content: "留言", IsReview: true}
		assert.Nil(t, env.db.Create(&m).Error)
		assert.Nil(t, env.db.Model(&m).UpdateColumn("created_at", at(day)).Error)
	}

	var commentPage PageResult[model.Comment]
	resp := env.do(t, http.MethodGet, "/comment/list?date_from=2026-03-01&date_to=2026-03-10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &commentPage)
	assert.Equal(t, int64(3), commentPage.Total)

	resp = env.do(t, http.MethodGet, "/comment/list?date_from=2026-03-06", nil)
	decodeData(t, resp.Data, &commentPage)
	assert.Equal(t, int64(1), commentPage.Total)

	var messagePage PageResult[model.Message]
	resp = env.do(t, http.MethodGet, "/message/list?date_to=2026-03-05", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &messagePage)
	assert.Equal(t, int64(2), messagePage.Total)

	for _, path := range []string{
		"/comment/list?date_from=2026-3-1",
		"/comment/list?date_from=2026-03-10&date_to=2026-03-09",
		"/message/list?date_to=not-a-date",
	} {
		assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodGet, path, nil).Code, path)
	}
}

func TestCommentDeleteCleansRepliesAndRedis(t *testing.T) {
	env := newTestEnv(t)
	env.engine.DELETE("/comment", (&Comment{}).Delete)

	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)
	user := model.UserAuth{Username: "u", Password: "x", UserInfo: &model.UserInfo{Nickname: "n"}}
	assert.Nil(t, env.db.Create(&user).Error)

	top, err := model.AddComment(env.db, user.ID, model.TYPE_ARTICLE, article.ID, "顶级评论", true)
	assert.Nil(t, err)
	reply, err := model.ReplyComment(env.db, user.ID, user.ID, top.ID, "回复", true)
	assert.Nil(t, err)
	// 另一条评论及其回复, 用来确认没被误删
	other, err := model.AddComment(env.db, user.ID, model.TYPE_ARTICLE, article.ID, "另一条", true)
	assert.Nil(t, err)
	otherReply, err := model.ReplyComment(env.db, user.ID, user.ID, other.ID, "另一条的回复", true)
	assert.Nil(t, err)

	likeKey := g.COMMENT_USER_LIKE_SET + itoa(user.ID)
	for _, id := range []int{top.ID, reply.ID, other.ID, otherReply.ID} {
		env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(id), 2)
		env.rdb.SAdd(rctx, likeKey, itoa(id))
	}

	// 计数备份表里也留一份: 删除后要同步清, 否则 Redis 清空时会补回已删评论的点赞
	assert.Nil(t, model.SaveCounterSnapshots(env.db, []model.CounterSnapshot{
		{Key: g.COMMENT_LIKE_COUNT, Member: itoa(top.ID)},
		{Key: g.COMMENT_LIKE_COUNT, Member: itoa(reply.ID)},
		{Key: g.COMMENT_LIKE_COUNT, Member: itoa(other.ID)},
		{Key: g.COMMENT_LIKE_COUNT, Member: itoa(otherReply.ID)},
		{Key: likeKey, Member: itoa(top.ID), Count: 1},
		{Key: likeKey, Member: itoa(reply.ID), Count: 1},
		{Key: likeKey, Member: itoa(other.ID), Count: 1},
		{Key: likeKey, Member: itoa(otherReply.ID), Count: 1},
	}))

	// 只删顶级评论, 它的回复应该一起消失
	resp := env.do(t, http.MethodDelete, "/comment", []int{top.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(2), resp.Data, "顶级评论 + 1 条回复")

	var left []model.Comment
	assert.Nil(t, env.db.Find(&left).Error)
	assert.Len(t, left, 2)

	var orphan int64
	assert.Nil(t, env.db.Model(&model.Comment{}).Where("parent_id = ?", top.ID).Count(&orphan).Error)
	assert.Zero(t, orphan, "不能留下 parent_id 指向已删评论的回复")

	// 被删的两条的 Redis 数据清掉了, 没被删的还在
	for _, id := range []int{top.ID, reply.ID} {
		assert.False(t, env.rdb.HExists(rctx, g.COMMENT_LIKE_COUNT, itoa(id)).Val(), itoa(id))
		assert.False(t, env.rdb.SIsMember(rctx, likeKey, itoa(id)).Val(), itoa(id))
	}
	for _, id := range []int{other.ID, otherReply.ID} {
		assert.True(t, env.rdb.HExists(rctx, g.COMMENT_LIKE_COUNT, itoa(id)).Val(), itoa(id))
		assert.True(t, env.rdb.SIsMember(rctx, likeKey, itoa(id)).Val(), itoa(id))
	}

	// 备份表同样只留下没被删的两条
	snaps, err := model.GetCounterSnapshots(env.db, g.COMMENT_LIKE_COUNT)
	assert.Nil(t, err)
	members := make([]string, 0, len(snaps))
	for _, snap := range snaps {
		members = append(members, snap.Member)
	}
	assert.ElementsMatch(t, []string{itoa(other.ID), itoa(otherReply.ID)}, members)

	// 用户点赞集合的备份同理
	setSnaps, err := model.GetCounterSnapshots(env.db, likeKey)
	assert.Nil(t, err)
	setMembers := make([]string, 0, len(setSnaps))
	for _, snap := range setSnaps {
		setMembers = append(setMembers, snap.Member)
	}
	assert.ElementsMatch(t, []string{itoa(other.ID), itoa(otherReply.ID)}, setMembers)
}

func TestMessageAPI(t *testing.T) {
	env := newTestEnv(t)
	api := Message{}
	env.engine.GET("/message/list", api.GetList)
	env.engine.PUT("/message/review", api.UpdateReview)
	env.engine.DELETE("/message", api.Delete)

	first := model.Message{Nickname: "张三", Content: "你好"}
	second := model.Message{Nickname: "李四", Content: "在吗", IsReview: true}
	env.db.Create(&first)
	env.db.Create(&second)

	var page PageResult[model.Message]

	resp := env.do(t, http.MethodGet, "/message/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(2), page.Total)

	// 昵称模糊匹配
	resp = env.do(t, http.MethodGet, "/message/list?nickname=张", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "你好", page.List[0].Content)

	// 内容关键字, 可与昵称叠加
	resp = env.do(t, http.MethodGet, "/message/list?content="+url.QueryEscape("在吗"), nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "李四", page.List[0].Nickname)

	resp = env.do(t, http.MethodGet, "/message/list?nickname="+url.QueryEscape("张三")+"&content="+url.QueryEscape("在吗"), nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)

	// 未审核的留言
	resp = env.do(t, http.MethodGet, "/message/list?is_review=false", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "张三", page.List[0].Nickname)

	resp = env.do(t, http.MethodPut, "/message/review", map[string]any{
		"ids": []int{first.ID}, "is_review": true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(1), resp.Data)

	resp = env.do(t, http.MethodDelete, "/message", []int{first.ID, second.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(2), resp.Data)

	resp = env.do(t, http.MethodGet, "/message/list", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)
}

func TestLinkAPI(t *testing.T) {
	env := newTestEnv(t)
	api := Link{}
	env.engine.GET("/link/list", api.GetList)
	env.engine.POST("/link", api.SaveOrUpdate)
	env.engine.DELETE("/link", api.Delete)

	resp := env.do(t, http.MethodPost, "/link", map[string]any{
		"name": "友链", "address": "https://example.com", "intro": "示例站点",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var created model.FriendLink
	decodeData(t, resp.Data, &created)
	assert.NotZero(t, created.ID)

	// 修改
	resp = env.do(t, http.MethodPost, "/link", map[string]any{
		"id": created.ID, "name": "友链(改)", "address": "https://example.org",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var page PageResult[model.FriendLink]
	resp = env.do(t, http.MethodGet, "/link/list?page_num=1&page_size=10", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "友链(改)", page.List[0].Name)

	// 关键字命中名称/地址/简介中的任意一个
	resp = env.do(t, http.MethodGet, "/link/list?keyword=example.org", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)

	resp = env.do(t, http.MethodGet, "/link/list?keyword=不存在", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)

	// 缺少必填字段
	resp = env.do(t, http.MethodPost, "/link", map[string]any{"name": "只有名称"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 超过列宽: 名称 50、其余 255
	resp = env.do(t, http.MethodPost, "/link", map[string]any{
		"name": strings.Repeat("名", linkNameMax+1), "address": "https://example.com",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/link", map[string]any{
		"name": "太长简介", "address": "https://example.com", "intro": strings.Repeat("长", linkTextMax+1),
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 前台会直接把地址拼进 <a href>, 只允许 http(s)
	resp = env.do(t, http.MethodPost, "/link", map[string]any{
		"name": "坏链", "address": "javascript:alert(1)",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	resp = env.do(t, http.MethodDelete, "/link", []int{created.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(1), resp.Data)
}

func TestOperationLogAPI(t *testing.T) {
	env := newTestEnv(t)
	api := OperationLog{}
	env.engine.GET("/operation/log/list", api.GetList)
	env.engine.DELETE("/operation/log", api.Delete)

	first := model.OperationLog{OptModule: "文章模块", OptDesc: "新增文章", Nickname: "admin"}
	second := model.OperationLog{OptModule: "用户模块", OptDesc: "修改密码", Nickname: "admin"}
	env.db.Create(&first)
	env.db.Create(&second)

	var page PageResult[model.OperationLog]

	resp := env.do(t, http.MethodGet, "/operation/log/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(2), page.Total)

	// 关键字匹配模块名或操作描述
	resp = env.do(t, http.MethodGet, "/operation/log/list?keyword=文章", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "文章模块", page.List[0].OptModule)

	resp = env.do(t, http.MethodGet, "/operation/log/list?keyword=修改密码", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)

	resp = env.do(t, http.MethodDelete, "/operation/log", []int{first.ID, second.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(2), resp.Data)

	resp = env.do(t, http.MethodGet, "/operation/log/list", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)
}

// 通知定位接口: 回复返回父评论与页码, 顶级评论 parent_id=0, 不存在的返回 null
func TestFrontLocateCommentAPI(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/comment/locate/:comment_id", (&Front{}).LocateComment)

	user := model.UserAuth{Username: "locate", Password: "123456", UserInfo: &model.UserInfo{Nickname: "locate"}}
	assert.Nil(t, env.db.Create(&user).Error)
	article := model.Article{Title: "定位", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)

	root, err := model.AddComment(env.db, user.ID, model.TYPE_ARTICLE, article.ID, "顶级", true)
	assert.Nil(t, err)

	replies := make([]*model.Comment, 0, 6)
	for i := 0; i < 6; i++ {
		reply, err := model.ReplyComment(env.db, user.ID, user.ID, root.ID, "回复", true)
		assert.Nil(t, err)
		replies = append(replies, reply)
	}

	resp := env.do(t, http.MethodGet, "/front/comment/locate/"+itoa(root.ID)+"?page_size=5", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var loc model.CommentLocateVO
	decodeData(t, resp.Data, &loc)
	assert.Equal(t, 0, loc.ParentId)
	assert.Equal(t, 1, loc.TopPageNum, "默认顶级评论每页 10 条")

	resp = env.do(t, http.MethodGet, "/front/comment/locate/"+itoa(replies[0].ID)+"?page_size=5", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &loc)
	assert.Equal(t, root.ID, loc.ParentId)
	assert.Equal(t, 2, loc.PageNum)

	// 又盖了一层更新的楼, 顶级评论页按 top_page_size 往后算
	_, err = model.AddComment(env.db, user.ID, model.TYPE_ARTICLE, article.ID, "更新的楼", true)
	assert.Nil(t, err)
	resp = env.do(t, http.MethodGet, "/front/comment/locate/"+itoa(root.ID)+"?page_size=5&top_page_size=1", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &loc)
	assert.Equal(t, 2, loc.TopPageNum, "top_page_size=1 时目标被更新的楼挤到第 2 页")

	// 已删除 / 不存在的 id: 前台安静地放弃定位
	resp = env.do(t, http.MethodGet, "/front/comment/locate/999999?page_size=5", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Nil(t, resp.Data)

	// 私密文章下的评论 / 父评论待审的回复: 前台看不到, 不能让定位接口泄露它们的存在
	secret := model.Article{Title: "私密", Status: model.STATUS_SECRET}
	assert.Nil(t, env.db.Create(&secret).Error)
	secretComment, err := model.AddComment(env.db, user.ID, model.TYPE_ARTICLE, secret.ID, "私密下", true)
	assert.Nil(t, err)
	hiddenRoot, err := model.AddComment(env.db, user.ID, model.TYPE_ARTICLE, article.ID, "待审的楼", false)
	assert.Nil(t, err)
	hiddenReply, err := model.ReplyComment(env.db, user.ID, user.ID, hiddenRoot.ID, "楼里的回复", true)
	assert.Nil(t, err)
	for _, id := range []int{secretComment.ID, hiddenRoot.ID, hiddenReply.ID} {
		resp = env.do(t, http.MethodGet, "/front/comment/locate/"+itoa(id)+"?page_size=5", nil)
		assert.Equal(t, g.SUCCESS, resp.Code)
		assert.Nil(t, resp.Data, "不可见的评论 %d", id)
	}
}

// 我的评论接口: 需要登录, 只返回自己审核通过的评论, 带文章标题
func TestFrontMyCommentsAPI(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/api/front/comment/my", (&Front{}).GetMyCommentList)

	me := model.UserAuth{Username: "me", Password: "123456", UserInfo: &model.UserInfo{Nickname: "我"}}
	assert.Nil(t, env.db.Create(&me).Error)
	article := model.Article{Title: "公开文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)

	other := model.UserAuth{Username: "other", Password: "123456", UserInfo: &model.UserInfo{Nickname: "别人"}}
	assert.Nil(t, env.db.Create(&other).Error)

	first, err := model.AddComment(env.db, me.ID, model.TYPE_ARTICLE, article.ID, "第一条", true)
	assert.Nil(t, err)
	_, err = model.AddComment(env.db, me.ID, model.TYPE_ARTICLE, article.ID, "待审核", false)
	assert.Nil(t, err)
	_, err = model.AddComment(env.db, other.ID, model.TYPE_ARTICLE, article.ID, "别人的", true)
	assert.Nil(t, err)

	env.loginAs(me.ID, me.Username)
	resp := env.do(t, http.MethodGet, "/api/front/comment/my?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var page PageResult[model.MyCommentVO]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total, "待审评论和别人的评论都不能算进来")
	assert.Len(t, page.List, 1)
	assert.Equal(t, first.ID, page.List[0].ID)
	assert.Equal(t, "公开文章", page.List[0].ArticleTitle)

	// 按文章标题 / 评论内容搜自己的评论
	for _, tc := range []struct {
		keyword string
		want    int64
	}{
		{"公开", 1},
		{"第一条", 1},
		{"不存在的词", 0},
	} {
		resp = env.do(t, http.MethodGet, "/api/front/comment/my?keyword="+url.QueryEscape(tc.keyword), nil)
		assert.Equal(t, g.SUCCESS, resp.Code, tc.keyword)
		decodeData(t, resp.Data, &page)
		assert.Equal(t, tc.want, page.Total, tc.keyword)
	}

	// 关键字和别的列表筛选口径一致, 超长直接拒绝
	tooLong := url.QueryEscape(strings.Repeat("a", filterKeywordMaxRunes+1))
	resp = env.do(t, http.MethodGet, "/api/front/comment/my?keyword="+tooLong, nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}
