package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 只能评论公开的文章 / 说说; 友链页 topic_id 固定为 0
func TestFrontCommentRequiresOpenTopic(t *testing.T) {
	env := newTestEnv(t)
	env.loginAsFullUser(7, "tester", "测试昵称")
	env.engine.POST("/front/comment", (&Front{}).SaveComment)

	public := model.Article{Title: "公开", Status: model.STATUS_PUBLIC}
	secret := model.Article{Title: "私密", Status: model.STATUS_SECRET}
	draft := model.Article{Title: "草稿", Status: model.STATUS_DRAFT}
	deleted := model.Article{Title: "回收站", Status: model.STATUS_PUBLIC, IsDelete: true}
	for _, a := range []*model.Article{&public, &secret, &draft, &deleted} {
		assert.Nil(t, env.db.Create(a).Error)
	}
	publicTalk := model.Talk{Content: "公开说说", Status: model.STATUS_PUBLIC}
	secretTalk := model.Talk{Content: "私密说说", Status: model.STATUS_SECRET}
	assert.Nil(t, env.db.Create(&publicTalk).Error)
	assert.Nil(t, env.db.Create(&secretTalk).Error)

	post := func(typ, topic int, content string) int {
		return env.do(t, http.MethodPost, "/front/comment", map[string]any{
			"type": typ, "topic_id": topic, "content": content,
		}).Code
	}
	assert.Equal(t, g.SUCCESS, post(model.TYPE_ARTICLE, public.ID, "a"))
	assert.Equal(t, g.SUCCESS, post(model.TYPE_TALK, publicTalk.ID, "b"))
	assert.Equal(t, g.SUCCESS, post(model.TYPE_LINK, 0, "c"))

	for i, bad := range [][2]int{
		{model.TYPE_ARTICLE, secret.ID}, {model.TYPE_ARTICLE, draft.ID}, {model.TYPE_ARTICLE, deleted.ID},
		{model.TYPE_ARTICLE, 99999}, {model.TYPE_ARTICLE, 0},
		{model.TYPE_TALK, secretTalk.ID}, {model.TYPE_TALK, 99999},
		{model.TYPE_LINK, public.ID},
	} {
		assert.Equal(t, g.ErrRequest.Code(), post(bad[0], bad[1], "x"+strconv.Itoa(i)), "type=%d topic=%d", bad[0], bad[1])
	}

	var count int64
	env.db.Model(&model.Comment{}).Count(&count)
	assert.Equal(t, int64(3), count, "被拒的评论不能入库")
}

// 回复必须挂在顶级评论下, 被回复的人必须在这条楼里
func TestFrontReplyTargetValidated(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/front/comment", (&Front{}).SaveComment)

	article := model.Article{Title: "公开", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)
	root, err := model.AddComment(env.db, 2, model.TYPE_ARTICLE, article.ID, "楼主", true)
	assert.Nil(t, err)
	reply, err := model.ReplyComment(env.db, 3, 2, root.ID, "二楼", true)
	assert.Nil(t, err)

	env.loginAsFullUser(7, "tester", "测试昵称")
	replyTo := func(parent, user int) int {
		return env.do(t, http.MethodPost, "/front/comment", map[string]any{
			"type": model.TYPE_ARTICLE, "topic_id": article.ID, "content": "回复" + strconv.Itoa(parent) + "-" + strconv.Itoa(user),
			"parent_id": parent, "reply_user_id": user,
		}).Code
	}
	assert.Equal(t, g.SUCCESS, replyTo(root.ID, 2), "回复楼主")
	assert.Equal(t, g.SUCCESS, replyTo(root.ID, 3), "回复楼里的人")
	assert.Equal(t, g.ErrRequest.Code(), replyTo(root.ID, 42), "不在楼里的人")
	assert.Equal(t, g.ErrRequest.Code(), replyTo(reply.ID, 3), "父评论不能是回复")
	assert.Equal(t, g.ErrRequest.Code(), replyTo(99999, 2), "父评论不存在")

	// 文章转为私密后不能再回复
	assert.Nil(t, env.db.Model(&article).Update("status", model.STATUS_SECRET).Error)
	assert.Equal(t, g.ErrRequest.Code(), replyTo(root.ID, 2))
}

// 不公开的主题读不到评论和回复; 不带 topic_id 不会把所有文章的评论混在一起返回
func TestFrontCommentListHidesClosedTopics(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/comment/list", (&Front{}).GetCommentList)
	env.engine.GET("/front/comment/replies/:comment_id", (&Front{}).GetReplyListByCommentId)

	public := model.Article{Title: "公开", Status: model.STATUS_PUBLIC}
	secret := model.Article{Title: "私密", Status: model.STATUS_SECRET}
	assert.Nil(t, env.db.Create(&public).Error)
	assert.Nil(t, env.db.Create(&secret).Error)
	publicRoot, err := model.AddComment(env.db, 2, model.TYPE_ARTICLE, public.ID, "公开文章的评论", true)
	assert.Nil(t, err)
	secretRoot, err := model.AddComment(env.db, 2, model.TYPE_ARTICLE, secret.ID, "私密文章的评论", true)
	assert.Nil(t, err)
	_, err = model.ReplyComment(env.db, 3, 2, secretRoot.ID, "私密文章的回复", true)
	assert.Nil(t, err)

	list := func(query string) PageResult[model.CommentVO] {
		var page PageResult[model.CommentVO]
		decodeData(t, env.do(t, http.MethodGet, "/front/comment/list?page_num=1&page_size=10&"+query, nil).Data, &page)
		return page
	}
	assert.Len(t, list("type=1&topic_id="+strconv.Itoa(public.ID)).List, 1)
	assert.Empty(t, list("type=1&topic_id="+strconv.Itoa(secret.ID)).List)
	assert.Empty(t, list("type=1").List, "不带 topic_id")
	assert.Empty(t, list("").List, "不带 type")

	var replies []model.CommentVO
	decodeData(t, env.do(t, http.MethodGet, "/front/comment/replies/"+strconv.Itoa(secretRoot.ID)+"?page_num=1&page_size=10", nil).Data, &replies)
	assert.Empty(t, replies)

	// 顶级评论待审时, 它下面已过审的回复也不能从回复接口单独读出来
	hiddenRoot, err := model.AddComment(env.db, 2, model.TYPE_ARTICLE, public.ID, "待审的楼", false)
	assert.Nil(t, err)
	_, err = model.ReplyComment(env.db, 3, 2, hiddenRoot.ID, "楼里的回复", true)
	assert.Nil(t, err)
	decodeData(t, env.do(t, http.MethodGet, "/front/comment/replies/"+strconv.Itoa(hiddenRoot.ID)+"?page_num=1&page_size=10", nil).Data, &replies)
	assert.Empty(t, replies, "父评论未过审时回复不能露出来")

	// 公开且已过审的楼照常返回它的回复
	_, err = model.ReplyComment(env.db, 3, 2, publicRoot.ID, "公开楼的回复", true)
	assert.Nil(t, err)
	var visible []model.CommentVO
	decodeData(t, env.do(t, http.MethodGet, "/front/comment/replies/"+strconv.Itoa(publicRoot.ID)+"?page_num=1&page_size=10", nil).Data, &visible)
	assert.Len(t, visible, 1)
}
