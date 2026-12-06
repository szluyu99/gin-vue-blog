package handle

import (
	"encoding/json"
	"gin-blog/internal/model"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 这些值只属于账号本身, 不能出现在任何前台公开接口里
var privateUserValues = []string{
	"secret-login@example.com", // 登录用户名
	"private-mail@example.com", // 邮箱
	"203.0.113.77",             // 最近登录 IP
	"测试属地",                     // IP 属地
	"last_login_time", "is_super", "is_disable", "ip_address", "ip_source", "username", "email",
}

func seedPublicUser(t *testing.T, env *testEnv) model.UserAuth {
	t.Helper()
	now := time.Now()
	u := model.UserAuth{
		Username: "secret-login@example.com", Password: "hash",
		IpAddress: "203.0.113.77", IpSource: "测试属地", LastLoginTime: &now,
		UserInfo: &model.UserInfo{Nickname: "公开昵称", Email: "private-mail@example.com", Avatar: "/a.png", Website: "https://me.example.com"},
	}
	assert.Nil(t, env.db.Create(&u).Error)
	return u
}

func assertNoPrivateUserData(t *testing.T, data any) {
	t.Helper()
	raw, err := json.Marshal(data)
	assert.Nil(t, err)
	body := string(raw)
	for _, v := range privateUserValues {
		assert.NotContains(t, body, v)
	}
	// 前台要用的还在
	assert.Contains(t, body, "公开昵称")
	assert.Contains(t, body, "/a.png")
	assert.Contains(t, body, "https://me.example.com")
}

func TestFrontCommentsDoNotExposePrivateUserData(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/comment/list", (&Front{}).GetCommentList)
	env.engine.GET("/front/comment/replies/:comment_id", (&Front{}).GetReplyListByCommentId)

	u := seedPublicUser(t, env)
	article := model.Article{Title: "t", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)
	root, err := model.AddComment(env.db, u.ID, model.TYPE_ARTICLE, article.ID, "评论", true)
	assert.Nil(t, err)
	_, err = model.ReplyComment(env.db, u.ID, u.ID, root.ID, "回复", true)
	assert.Nil(t, err)

	list := env.do(t, http.MethodGet, "/front/comment/list?topic_id="+strconv.Itoa(article.ID)+"&type=1&page_num=1&page_size=10", nil)
	assert.Equal(t, 0, list.Code)
	assertNoPrivateUserData(t, list.Data)

	replies := env.do(t, http.MethodGet, "/front/comment/replies/"+strconv.Itoa(root.ID)+"?page_num=1&page_size=10", nil)
	assert.Equal(t, 0, replies.Code)
	assertNoPrivateUserData(t, replies.Data)

	// 结构仍是前台认识的 user.info.nickname / reply_user.info.nickname
	var page PageResult[map[string]any]
	decodeData(t, list.Data, &page)
	reply := page.List[0]["reply_list"].([]any)[0].(map[string]any)
	assert.Equal(t, "公开昵称", reply["user"].(map[string]any)["info"].(map[string]any)["nickname"])
	assert.Equal(t, "公开昵称", reply["reply_user"].(map[string]any)["info"].(map[string]any)["nickname"])
}

func TestFrontTalksDoNotExposePrivateUserData(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/talk/list", (&Front{}).GetTalkList)
	env.engine.GET("/front/talk/:id", (&Front{}).GetTalk)

	u := seedPublicUser(t, env)
	talk := model.Talk{UserId: u.ID, Content: "说说", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&talk).Error)

	list := env.do(t, http.MethodGet, "/front/talk/list?page_num=1&page_size=10", nil)
	assert.Equal(t, 0, list.Code)
	assertNoPrivateUserData(t, list.Data)

	detail := env.do(t, http.MethodGet, "/front/talk/"+strconv.Itoa(talk.ID), nil)
	assert.Equal(t, 0, detail.Code)
	assertNoPrivateUserData(t, detail.Data)
}
