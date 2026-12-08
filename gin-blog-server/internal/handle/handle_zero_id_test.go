package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 回归: id=0 时结构体主键条件会被 GORM 省略, PUT /user 会改到第一个账号上,
// 而且因为 0 != 当前用户 id, 还能绕过「不能改自己的角色」。
func TestUpdateUserWithZeroIDDoesNotTouchFirstUser(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user", (&User{}).Update)

	first := createUser(t, env, "admin", "管理员", "123456")
	second := createUser(t, env, "other", "别人", "123456")
	env.user = second

	resp := env.do(t, http.MethodPut, "/user", map[string]any{
		"id": 0, "nickname": "被改掉的昵称",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "用户不存在")

	var got model.UserInfo
	assert.Nil(t, env.db.First(&got, first.UserInfoId).Error)
	assert.Equal(t, "管理员", got.Nickname)
}

// 强制下线一个 id=0 的用户原来也返回成功, 实际一行 token 都没动
func TestForceOfflineRejectsMissingUser(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/user/offline/:id", (&User{}).ForceOffline)

	first := createUser(t, env, "admin", "管理员", "123456")
	second := createUser(t, env, "other", "别人", "123456")
	env.user = second

	for _, id := range []string{"0", "999999"} {
		resp := env.do(t, http.MethodPost, "/user/offline/"+id, nil)
		assert.Equal(t, g.ErrRequest.Code(), resp.Code)
		assert.Contains(t, resp.Message, "用户不存在")
	}

	// 第一个账号的 token 版本没有被顺手 +1
	var got model.UserAuth
	assert.Nil(t, env.db.First(&got, first.ID).Error)
	assert.Equal(t, first.TokenVersion, got.TokenVersion)
}
