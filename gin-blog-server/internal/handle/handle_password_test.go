package handle

import (
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

// 邮件服务配置齐了才会真的走发信流程; 测试里指向本机 1 端口,
// 模板也解析不到, 最终一定发信失败, 正好覆盖"发信失败仍然返回成功"的分支
func withEmailConf(t *testing.T) {
	t.Helper()

	// 邮件链接只接受可信站点地址, 配置了邮件服务的场景也要有 SITE_URL
	t.Setenv("SITE_URL", "https://blog.example.com")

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
	old := sendMail
	sendMail = func(email string, _ *utils.EmailData) error {
		time.Sleep(time.Second) // 慢 SMTP
		sent <- email
		return nil
	}
	t.Cleanup(func() { sendMail = old })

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

// 没配 SITE_URL / 跨域白名单时不能退回请求 Host 拼邮件链接:
// Host 由客户端控制, 攻击者可以让受害者收到的重置链接指向自己的服务器
func TestForgotPasswordRequiresTrustedSiteURL(t *testing.T) {
	withEmailConf(t)
	t.Setenv("SITE_URL", "")

	env := newTestEnv(t)
	env.engine.POST("/password/forgot", (&UserAuth{}).ForgotPassword)
	createUser(t, env, "abc@qq.com", "用户", "123456")

	resp := env.do(t, http.MethodPost, "/password/forgot", map[string]any{"email": "abc@qq.com"})
	assert.Equal(t, g.ErrSiteURLNotConfigured.Code(), resp.Code)
	// 连冷却键 / 一次性 code 都不应该产生, 更不会发信
	assert.Zero(t, countKeysWithPrefix(env, g.PASSWORD_RESET_COOLDOWN))
	assert.Zero(t, countKeysWithPrefix(env, g.PASSWORD_RESET))
}

// 重置链接用的是配置里的站点地址, 不是请求里的 Host
func TestForgotPasswordLinkUsesTrustedBase(t *testing.T) {
	withEmailConf(t)
	// 只留跨域白名单作为可信来源, 这样一旦退回请求 Host 就会拼出 evil.example
	t.Setenv("SITE_URL", "")
	g.GetConfig().Server.AllowedOrigins = []string{"https://blog.example.com"}

	var sentURL string
	oldSend := sendMail
	done := make(chan struct{}, 1)
	sendMail = func(_ string, data *utils.EmailData) error {
		sentURL = string(data.URL)
		done <- struct{}{}
		return nil
	}
	t.Cleanup(func() { sendMail = oldSend })

	env := newTestEnv(t)
	env.engine.POST("/password/forgot", (&UserAuth{}).ForgotPassword)
	createUser(t, env, "abc@qq.com", "用户", "123456")

	resp := env.doWithHeader(t, http.MethodPost, "/password/forgot", map[string]any{"email": "abc@qq.com"}, map[string]string{
		"Host":              "evil.example",
		"X-Forwarded-Proto": "http",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("没有发出重置邮件")
	}
	assert.True(t, strings.HasPrefix(sentURL, "https://blog.example.com/reset-password?code="), sentURL)
	assert.NotContains(t, sentURL, "evil.example")
}

// 邮件链接地址也可以取 CORS 白名单里的站点域名
func TestTrustedSiteBaseURLFallbacks(t *testing.T) {
	t.Setenv("SITE_URL", "")
	old := g.Conf
	g.Conf = &g.Config{}
	t.Cleanup(func() { g.Conf = old })

	_, ok := trustedSiteBaseURL()
	assert.False(t, ok)

	// 白名单里的 "*" 不是可用的邮件链接地址
	g.Conf.Server.AllowedOrigins = []string{"*"}
	_, ok = trustedSiteBaseURL()
	assert.False(t, ok)

	g.Conf.Server.AllowedOrigins = []string{"  https://blog.example.com/  "}
	base, ok := trustedSiteBaseURL()
	assert.True(t, ok)
	assert.Equal(t, "https://blog.example.com", base)

	t.Setenv("SITE_URL", "https://site.example.org/")
	base, ok = trustedSiteBaseURL()
	assert.True(t, ok)
	assert.Equal(t, "https://site.example.org", base)
}

// 每个账号每天的找回密码邮件有上限: 60 秒冷却换 IP 就能绕过,
// 没有日上限时可以对同一个邮箱持续轰炸
func TestForgotPasswordDailyQuota(t *testing.T) {
	withEmailConf(t)

	env := newTestEnv(t)
	env.engine.POST("/password/forgot", (&UserAuth{}).ForgotPassword)
	user := createUser(t, env, "abc@qq.com", "用户", "123456")

	// 把该账号当天的配额预先用完 (日配额按本地自然日分段)
	now := time.Now()
	y, m, d := now.Date()
	dayStart := time.Date(y, m, d, 0, 0, 0, 0, now.Location())
	key := fmt.Sprintf("%s%s:user:%d:%d", rateLimitKeyPrefix, "password-reset-mail", user.ID, dayStart.Unix())
	env.rdb.Set(rctx, key, passwordResetDailyLimit, dayStart.AddDate(0, 0, 1).Sub(now))

	resp := env.do(t, http.MethodPost, "/password/forgot", map[string]any{"email": "abc@qq.com"})
	// 超限和冷却一样静默成功, 不暴露账号是否存在
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Zero(t, countKeysWithPrefix(env, g.PASSWORD_RESET), "超限后不能再生成一次性 code")
}

// MySQL 的 username 列不区分重音 / 大小写, 请求里的变体地址也能匹配到账号;
// 验证码必须发给账号登记时保存的地址, 不能发给请求方自己输入的字符串
func TestForgotPasswordSendsToStoredAddress(t *testing.T) {
	withEmailConf(t)

	sent := make(chan string, 1)
	oldMail := sendMail
	sendMail = func(email string, _ *utils.EmailData) error {
		sent <- email
		return nil
	}
	t.Cleanup(func() { sendMail = oldMail })

	// 模拟 ci collation 匹配: 输入是带重音的变体, 匹配到的是登记账号
	oldLookup := getUserAuthForReset
	getUserAuthForReset = func(_ *gorm.DB, _ string) (*model.UserAuth, error) {
		return &model.UserAuth{
			Model:    model.Model{ID: 42},
			Username: "admin@example.com",
		}, nil
	}
	t.Cleanup(func() { getUserAuthForReset = oldLookup })

	env := newTestEnv(t)
	env.engine.POST("/password/forgot", (&UserAuth{}).ForgotPassword)

	resp := env.do(t, http.MethodPost, "/password/forgot", map[string]any{"email": "ádmin@example.com"})
	assert.Equal(t, g.SUCCESS, resp.Code)

	select {
	case email := <-sent:
		assert.Equal(t, "admin@example.com", email, "收件人必须是账号登记地址")
	case <-time.After(5 * time.Second):
		t.Fatal("重置邮件没有发出")
	}
}
