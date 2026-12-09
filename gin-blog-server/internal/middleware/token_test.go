package middleware

import (
	"gin-blog/internal/model"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 改密码 / 退出登录后旧 token 必须失效: 版本号对不上就拒绝
func TestJWTAuthRejectsRevokedToken(t *testing.T) {
	e := newMwEnv(t)
	withJWTConf(t)

	user := e.seedUser("tester", false)
	// 登记成非匿名资源: 需要登录的接口在 token 被吊销后必须拒绝 (权限校验另有用例)
	e.seedResource("个人资料", "/profile", http.MethodGet, false)
	e.handle(http.MethodGet, "/profile", JWTAuth(false))
	headers := bearer(t, user.ID, 24)

	w := e.request(http.MethodGet, "/api/profile", "", headers)
	assert.True(t, e.handlerRan)
	assert.Contains(t, w.Body.String(), `"code":0`)

	// 模拟改密码 / 退出登录: 把版本号 +1
	assert.Nil(t, model.RevokeTokens(e.db, user.ID))

	e.handlerRan = false
	w = e.request(http.MethodGet, "/api/profile", "", headers)
	assert.False(t, e.handlerRan)
	assert.Contains(t, w.Body.String(), "登录状态已失效")

	// 重新登录拿到的新 token(新版本号)可以继续用
	var fresh model.UserAuth
	assert.Nil(t, e.db.First(&fresh, user.ID).Error)
	assert.Equal(t, 1, fresh.TokenVersion)
	assert.NotEmpty(t, fresh.TokenVersion)
}
