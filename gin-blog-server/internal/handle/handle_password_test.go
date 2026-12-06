package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 邮件服务配置齐了才会真的走发信流程; 测试里指向本机 1 端口,
// 模板也解析不到, 最终一定发信失败, 正好覆盖"发信失败仍然返回成功"的分支
func withEmailConf(t *testing.T) {
	t.Helper()

	old := g.Conf
	g.Conf = &g.Config{}
	g.Conf.Email.Host = "127.0.0.1"
	g.Conf.Email.Port = 1
	g.Conf.Email.From = "blog@example.com"
	g.Conf.Email.SmtpUser = "blog@example.com"
	g.Conf.Email.SmtpPass = "test-pass"
	t.Cleanup(func() { g.Conf = old })
}

func countKeysWithPrefix(env *testEnv, prefix string) int {
	n := 0
	for _, key := range env.mr.Keys() {
		if strings.HasPrefix(key, prefix) {
			n++
		}
	}
	return n
}

func TestForgotPasswordRequiresEmailConfig(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/password/forgot", (&UserAuth{}).ForgotPassword)

	createUser(t, env, "abc@qq.com", "用户", "123456")

	// 测试环境的 Email 段是空的: 明确告诉用户去找站长, 而不是假装发信成功
	resp := env.do(t, http.MethodPost, "/password/forgot", map[string]any{"email": "abc@qq.com"})
	assert.Equal(t, g.ErrEmailNotConfigured.Code(), resp.Code)
}

func TestForgotPasswordDoesNotRevealAccount(t *testing.T) {
	withEmailConf(t)

	env := newTestEnv(t)
	env.engine.POST("/password/forgot", (&UserAuth{}).ForgotPassword)

	user := createUser(t, env, "abc@qq.com", "用户", "123456")

	// 不存在的账号同样返回成功
	resp := env.do(t, http.MethodPost, "/password/forgot", map[string]any{"email": "nobody@qq.com"})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Zero(t, countKeysWithPrefix(env, g.PASSWORD_RESET_COOLDOWN), "不存在的账号不应产生冷却键")

	// 存在的账号: 发信失败(测试环境没有 SMTP/模板), 对外仍是成功
	resp = env.do(t, http.MethodPost, "/password/forgot", map[string]any{"email": "abc@qq.com"})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, 1, countKeysWithPrefix(env, g.PASSWORD_RESET_COOLDOWN))
	// 发不出去的 code 不该留在 Redis 里 (后台发信, 等它失败后清理)
	assert.Eventually(t, func() bool {
		return countKeysWithPrefix(env, g.PASSWORD_RESET) == 0
	}, 5*time.Second, 10*time.Millisecond)

	// 60 秒冷却: 再来一次不重复发信, 也不报错
	resp = env.do(t, http.MethodPost, "/password/forgot", map[string]any{"email": "abc@qq.com"})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, 1, countKeysWithPrefix(env, g.PASSWORD_RESET_COOLDOWN))
	assert.True(t, env.mr.Exists(g.PASSWORD_RESET_COOLDOWN+itoa(user.ID)))
}

func TestResetPassword(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/password/reset", (&UserAuth{}).ResetPassword)

	user := createUser(t, env, "abc@qq.com", "用户", "123456")

	// code 不存在
	resp := env.do(t, http.MethodPost, "/password/reset", map[string]any{
		"code": "not-exist", "password": "newpass",
	})
	assert.Equal(t, g.ErrResetCodeInvalid.Code(), resp.Code)

	// 邮件里的 code 用过一次就失效
	code := "valid-code"
	env.rdb.Set(rctx, g.PASSWORD_RESET+code, user.ID, time.Minute)
	// 顺手放一个冷却键, 重置成功后应该被清掉
	env.rdb.Set(rctx, g.PASSWORD_RESET_COOLDOWN+itoa(user.ID), true, time.Minute)

	resp = env.do(t, http.MethodPost, "/password/reset", map[string]any{
		"code": code, "password": "newpass6",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var updated model.UserAuth
	assert.Nil(t, env.db.First(&updated, user.ID).Error)
	assert.True(t, utils.BcryptCheck("newpass6", updated.Password))
	assert.False(t, utils.BcryptCheck("123456", updated.Password))
	// 密码变了, 旧 token 要被撤销
	assert.Equal(t, 1, updated.TokenVersion)
	assert.False(t, env.mr.Exists(g.PASSWORD_RESET+code))
	assert.False(t, env.mr.Exists(g.PASSWORD_RESET_COOLDOWN+itoa(user.ID)))

	// 同一个 code 再用一次被拒
	resp = env.do(t, http.MethodPost, "/password/reset", map[string]any{
		"code": code, "password": "another6",
	})
	assert.Equal(t, g.ErrResetCodeInvalid.Code(), resp.Code)
}

func TestResetPasswordRejectsDisabledUser(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/password/reset", (&UserAuth{}).ResetPassword)

	user := createUser(t, env, "abc@qq.com", "用户", "123456")
	assert.Nil(t, env.db.Model(&model.UserAuth{}).Where("id = ?", user.ID).
		Update("is_disable", true).Error)

	code := "disabled-user-code"
	env.rdb.Set(rctx, g.PASSWORD_RESET+code, user.ID, time.Minute)

	resp := env.do(t, http.MethodPost, "/password/reset", map[string]any{
		"code": code, "password": "newpass6",
	})
	assert.Equal(t, g.ErrUserDisabled.Code(), resp.Code)
	// 被禁用的账号也不能把 code 留着反复试
	assert.False(t, env.mr.Exists(g.PASSWORD_RESET+code))
}

func TestResetPasswordRejectsBadStoredCode(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/password/reset", (&UserAuth{}).ResetPassword)

	code := "bad-value-code"
	env.rdb.Set(rctx, g.PASSWORD_RESET+code, "not-a-number", time.Minute)

	resp := env.do(t, http.MethodPost, "/password/reset", map[string]any{
		"code": code, "password": "newpass6",
	})
	assert.Equal(t, g.ErrResetCodeInvalid.Code(), resp.Code)
	assert.False(t, env.mr.Exists(g.PASSWORD_RESET+code))
}

// 存在的账号不能因为同步发信而明显变慢: 否则靠耗时就能判断邮箱有没有注册
func TestForgotPasswordDoesNotWaitForSMTP(t *testing.T) {
	withEmailConf(t)

	sent := make(chan string, 1)
	old := sendResetEmail
	sendResetEmail = func(email string, _ *utils.EmailData) error {
		time.Sleep(time.Second) // 慢 SMTP
		sent <- email
		return nil
	}
	t.Cleanup(func() { sendResetEmail = old })

	env := newTestEnv(t)
	env.engine.POST("/password/forgot", (&UserAuth{}).ForgotPassword)
	createUser(t, env, "abc@qq.com", "用户", "123456")

	start := time.Now()
	resp := env.do(t, http.MethodPost, "/password/forgot", map[string]any{"email": "abc@qq.com"})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Less(t, time.Since(start), 500*time.Millisecond, "请求不能等 SMTP 发完")

	// 信照样会发出去, code 也保留着
	select {
	case email := <-sent:
		assert.Equal(t, "abc@qq.com", email)
	case <-time.After(5 * time.Second):
		t.Fatal("重置邮件没有发出")
	}
	assert.Equal(t, 1, countKeysWithPrefix(env, g.PASSWORD_RESET))
}
