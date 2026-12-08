package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

func newBatchLimitEnv(t *testing.T) *testEnv {
	t.Helper()

	env := newTestEnv(t)
	env.loginAs(1, "admin")
	env.engine.DELETE("/article", (&Article{}).Delete)
	env.engine.DELETE("/notification", (&Notification{}).Delete)
	env.engine.DELETE("/upload", (&Upload{}).Delete)
	env.engine.PUT("/comment/review", (&Comment{}).UpdateReview)
	env.engine.POST("/role", (&Role{}).SaveOrUpdate)
	env.engine.PUT("/user", (&User{}).Update)
	return env
}

// 超过上限的 id 数组会被 GORM 展开成同样多的 SQL 占位符, 超过 SQLite / MySQL
// 的参数上限后整条语句失败。所有批量接口都要在进数据库前拦下
func TestBatchEndpointsRejectTooManyIDs(t *testing.T) {
	tooMany := make([]int, maxBatchIds+1)
	for i := range tooMany {
		tooMany[i] = i + 1
	}

	cases := []struct {
		name   string
		method string
		path   string
		body   any
	}{
		{"文章删除", http.MethodDelete, "/article", tooMany},
		{"通知删除", http.MethodDelete, "/notification", map[string]any{"ids": tooMany}},
		{"文件删除", http.MethodDelete, "/upload", map[string]any{"ids": tooMany}},
		{"评论审核", http.MethodPut, "/comment/review", map[string]any{"ids": tooMany, "is_review": true}},
	}

	env := newBatchLimitEnv(t)
	article := model.Article{Title: "保留", Status: 1}
	assert.Nil(t, env.db.Create(&article).Error)

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp := env.do(t, tc.method, tc.path, tc.body)
			assert.Equal(t, g.ErrRequest.Code(), resp.Code)
		})
	}

	// 角色授权 / 用户角色也是批量 id
	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "批量角色", "label": "batch-role", "resource_ids": tooMany,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// id 不能和当前登录用户 (1) 相同, 否则先被「不能改自己的角色」拦下
	Target := 100
	target := model.UserAuth{Model: model.Model{ID: Target}, Username: "batch-target"}
	assert.Nil(t, env.db.Create(&target).Error)
	resp = env.do(t, http.MethodPut, "/user", map[string]any{
		"id": Target, "nickname": "目标用户", "role_ids": tooMany,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 被拦下的请求不能真的删掉数据
	var keep model.Article
	assert.Nil(t, env.db.First(&keep, article.ID).Error)
}
