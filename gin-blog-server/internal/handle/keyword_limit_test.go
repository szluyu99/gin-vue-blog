package handle

import (
	g "gin-blog/internal/global"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

func newKeywordLimitEnv(t *testing.T) *testEnv {
	t.Helper()

	env := newTestEnv(t)
	env.loginAs(1, "admin")
	env.engine.GET("/article/list", (&Article{}).GetList)
	env.engine.GET("/category/list", (&Category{}).GetList)
	env.engine.GET("/comment/list", (&Comment{}).GetList)
	env.engine.GET("/message/list", (&Message{}).GetList)
	env.engine.GET("/user/list", (&User{}).GetList)
	env.engine.GET("/upload/list", (&Upload{}).GetList)
	return env
}

// 超长筛选内容会生成超长 LIKE 模式, SQLite 直接报 "pattern too complex",
// 用户看到的是数据库异常; 所有列表筛选都要在进库前按字数拦下
func TestListFiltersRejectOversizedKeyword(t *testing.T) {
	tooLong := strings.Repeat("a", filterKeywordMaxRunes+1)
	atLimit := strings.Repeat("a", filterKeywordMaxRunes)

	cases := []struct {
		name   string
		path   string
		param  string
		maxOut string
	}{
		{"文章标题", "/article/list", "title", tooLong},
		{"分类关键字", "/category/list", "keyword", tooLong},
		{"评论昵称", "/comment/list", "nickname", tooLong},
		{"评论所属文章", "/comment/list", "article_title", tooLong},
		{"留言昵称", "/message/list", "nickname", tooLong},
		{"留言内容", "/message/list", "content", tooLong},
		{"用户昵称", "/user/list", "nickname", tooLong},
		{"用户名", "/user/list", "username", tooLong},
		{"用户邮箱", "/user/list", "email", tooLong},
		{"媒体关键字", "/upload/list", "keyword", tooLong},
	}

	env := newKeywordLimitEnv(t)
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp := env.do(t, http.MethodGet, tc.path+"?"+tc.param+"="+tc.maxOut, nil)
			assert.Equal(t, g.ErrRequest.Code(), resp.Code)
		})
	}

	// 刚好到上限照常查询
	resp := env.do(t, http.MethodGet, "/article/list?title="+atLimit, nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
}
