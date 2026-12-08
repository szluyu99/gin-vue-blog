package handle

import (
	g "gin-blog/internal/global"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 回归: 注册时邮箱会去空白 / 转小写, 登录却原样查库; 从邮件客户端
// 复制邮箱时带上的空格或不同大小写会让正确密码也登不上。
func TestLoginNormalizesUsername(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/login", (&UserAuth{}).Login)
	createUser(t, env, "admin@qq.com", "管理员", "123456")

	for _, username := range []string{"admin@qq.com", "  Admin@QQ.com  ", "ADMIN@QQ.COM"} {
		resp := env.do(t, http.MethodPost, "/login", map[string]any{
			"username": username, "password": "123456",
		})
		assert.Equal(t, g.SUCCESS, resp.Code, username)
	}

	// 密码不对仍然失败, 归一化不能把校验也放宽
	resp := env.do(t, http.MethodPost, "/login", map[string]any{
		"username": " Admin@QQ.com ", "password": "wrong-pass",
	})
	assert.Equal(t, g.ErrLoginFail.Code(), resp.Code)
}
