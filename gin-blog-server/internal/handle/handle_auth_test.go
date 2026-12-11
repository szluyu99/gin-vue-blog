package handle

import (
	"encoding/base64"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"gin-blog/internal/utils/jwt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gin-contrib/sessions"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

// Login 会用 g.Conf.JWT 签发 token, 测试里给一份最小配置
func withJWTConf(t *testing.T) {
	t.Helper()

	old := g.Conf
	g.Conf = &g.Config{}
	g.Conf.JWT.Secret = "test-secret"
	g.Conf.JWT.Issuer = "test-issuer"
	g.Conf.JWT.Expire = 24
	t.Cleanup(func() { g.Conf = old })
}

func TestAuthLogin(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	api := UserAuth{}
	env.engine.POST("/login", api.Login)

	user := createUser(t, env, "admin@qq.com", "管理员", "123456")
	// 登录后需要能读到用户点赞过的文章/评论
	env.rdb.SAdd(rctx, g.ARTICLE_USER_LIKE_SET+itoa(user.ID), "1", "2")
	env.rdb.SAdd(rctx, g.COMMENT_USER_LIKE_SET+itoa(user.ID), "3")
	// 之前被强制下线的标记, 登录后要清掉
	env.rdb.Set(rctx, g.OFFLINE_USER+itoa(user.ID), true, 0)

	resp := env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "123456",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var vo LoginVO
	decodeData(t, resp.Data, &vo)
	assert.Equal(t, "管理员", vo.Nickname)
	assert.NotEmpty(t, vo.Token)
	assert.ElementsMatch(t, []string{"1", "2"}, vo.ArticleLikeSet)
	assert.Equal(t, []string{"3"}, vo.CommentLikeSet)

	// token 可以被解析回用户 ID
	claims, err := jwt.ParseToken("test-secret", "test-issuer", vo.Token)
	assert.Nil(t, err)
	assert.Equal(t, user.ID, claims.UserId)

	assert.False(t, env.mr.Exists(g.OFFLINE_USER+itoa(user.ID)))

	// 登录信息(IP + 时间)被记录
	var updated model.UserAuth
	assert.Nil(t, env.db.First(&updated, user.ID).Error)
	assert.NotNil(t, updated.LastLoginTime)
}

func TestAuthLoginFailed(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	env.engine.POST("/login", (&UserAuth{}).Login)

	createUser(t, env, "admin@qq.com", "管理员", "123456")

	// 缺少字段
	resp := env.do(t, http.MethodPost, "/login", map[string]any{"username": "admin@qq.com"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 用户不存在与密码错误返回同一个错误码, 否则可以靠错误码枚举用户名
	resp = env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "nobody@qq.com", "password": "123456",
	})
	assert.Equal(t, g.ErrLoginFail.Code(), resp.Code)

	resp = env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "wrong",
	})
	assert.Equal(t, g.ErrLoginFail.Code(), resp.Code)
}

// Redis 运行期故障时, 点赞集合读不到不能挡住登录: 它只影响返回里的点赞态展示
func TestAuthLoginSucceedsWhenRedisLikeSetFails(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	env.engine.POST("/login", (&UserAuth{}).Login)
	createUser(t, env, "admin@qq.com", "管理员", "123456")

	env.mr.SetError("LOADING Redis is loading the dataset in memory")
	defer env.mr.SetError("")

	resp := env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "123456",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var vo LoginVO
	decodeData(t, resp.Data, &vo)
	assert.NotEmpty(t, vo.Token)
	assert.Empty(t, vo.ArticleLikeSet)
	assert.Empty(t, vo.CommentLikeSet)
}

// 被禁用的账号不能登录: 后台的禁用开关以前只写库不读, 等于完全没生效
func TestAuthLoginDisabledUser(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	env.engine.POST("/login", (&UserAuth{}).Login)

	user := createUser(t, env, "admin@qq.com", "管理员", "123456")
	assert.Nil(t, model.UpdateUserDisable(env.db, user.ID, true))

	resp := env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "123456",
	})
	assert.Equal(t, g.ErrUserDisabled.Code(), resp.Code)
}

// 登录会写日志: 成功一条、各种失败各一条, 便于事后看撞库
func TestAuthLoginWritesLoginLog(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	env.engine.POST("/login", (&UserAuth{}).Login)

	user := createUser(t, env, "admin@qq.com", "管理员", "123456")

	// 成功
	resp := env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "123456",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var logs []model.LoginLog
	assert.Nil(t, env.db.Order("id").Find(&logs).Error)
	assert.Len(t, logs, 1)
	assert.Equal(t, model.LOGIN_SUCCESS, logs[0].Status)
	assert.Equal(t, user.ID, logs[0].UserId)
	assert.Equal(t, "管理员", logs[0].Nickname, "成功时要记下昵称")
	assert.Empty(t, logs[0].Message)

	// 密码错误
	env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "wrong",
	})
	// 用户不存在
	env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "nobody@qq.com", "password": "123456",
	})

	assert.Nil(t, env.db.Order("id").Find(&logs).Error)
	assert.Len(t, logs, 3)
	assert.Equal(t, model.LOGIN_FAIL, logs[1].Status)
	assert.Equal(t, "用户名或密码错误", logs[1].Message)
	assert.Equal(t, user.ID, logs[1].UserId, "密码错误时用户是存在的, 要记下 id")
	assert.Equal(t, model.LOGIN_FAIL, logs[2].Status)
	assert.Equal(t, 0, logs[2].UserId, "用户不存在时没有 id")
	assert.Equal(t, "nobody@qq.com", logs[2].Username)
}

// 被禁用的账号登录也要留一条日志, 写明原因
func TestAuthLoginLogForDisabledUser(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	env.engine.POST("/login", (&UserAuth{}).Login)

	user := createUser(t, env, "admin@qq.com", "管理员", "123456")
	assert.Nil(t, model.UpdateUserDisable(env.db, user.ID, true))

	resp := env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "123456",
	})
	assert.Equal(t, g.ErrUserDisabled.Code(), resp.Code)

	var logs []model.LoginLog
	assert.Nil(t, env.db.Find(&logs).Error)
	assert.Len(t, logs, 1)
	assert.Equal(t, model.LOGIN_FAIL, logs[0].Status)
	assert.Equal(t, "账号已被禁用", logs[0].Message)
}

// 连续失败达到上限后直接拒绝, 即使密码正确
func TestAuthLoginLockedAfterTooManyFails(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	env.engine.POST("/login", (&UserAuth{}).Login)

	createUser(t, env, "admin@qq.com", "管理员", "123456")
	wrong := map[string]any{"username": "admin@qq.com", "password": "wrong"}

	for i := 0; i < loginMaxFail; i++ {
		resp := env.do(t, http.MethodPost, "/login", wrong)
		assert.Equal(t, g.ErrLoginFail.Code(), resp.Code, "第 %d 次失败", i+1)
	}

	// 密码正确也被拦住
	resp := env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "123456",
	})
	assert.Equal(t, g.ErrLoginLocked.Code(), resp.Code)

	// 换一个 IP 不受影响: 计数是按 用户名+IP 记的
	resp = env.doWithHeader(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "123456",
	}, map[string]string{"X-Real-IP": "10.0.0.9"})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 冷却时间过后可以再登录
	env.mr.FastForward(loginFailWindow + time.Second)
	resp = env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "123456",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 登录成功要清掉之前的失败计数, 否则攒够 5 次后正常用户也会被锁
func TestAuthLoginSuccessResetsFailCount(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	env.engine.POST("/login", (&UserAuth{}).Login)

	createUser(t, env, "admin@qq.com", "管理员", "123456")

	for i := 0; i < loginMaxFail-1; i++ {
		env.do(t, http.MethodPost, "/login", map[string]any{
			"username": "admin@qq.com", "password": "wrong",
		})
	}

	resp := env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "123456",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 计数被清掉, 之后再失败一次也不会触发锁定
	resp = env.do(t, http.MethodPost, "/login", map[string]any{
		"username": "admin@qq.com", "password": "wrong",
	})
	assert.Equal(t, g.ErrLoginFail.Code(), resp.Code)
}

func TestAuthLogout(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	api := UserAuth{}
	env.engine.POST("/login", api.Login)
	env.engine.POST("/logout", api.Logout)

	user := createUser(t, env, "admin@qq.com", "管理员", "123456")
	env.rdb.Set(rctx, g.ONLINE_USER+itoa(user.ID), true, 0)

	// 生产环境 /logout 挂在 JWTAuth(false) 后面, token 有效时用户已经在 context 里
	env.user = user
	resp := env.do(t, http.MethodPost, "/logout", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	// 在线标记被清掉, token 版本 +1 (已签发的 token 全部失效)
	assert.False(t, env.mr.Exists(g.ONLINE_USER+itoa(user.ID)))
	var after model.UserAuth
	assert.Nil(t, env.db.First(&after, user.ID).Error)
	assert.Equal(t, user.TokenVersion+1, after.TokenVersion)

	env.user = nil
	// 没登录时调用也返回成功
	resp = env.do(t, http.MethodPost, "/logout", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
}

func TestAuthRegisterInvalid(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/register", (&UserAuth{}).Register)

	createUser(t, env, "admin@qq.com", "管理员", "123456")

	// 密码长度不满足 min=4
	resp := env.do(t, http.MethodPost, "/register", map[string]any{
		"email": "new@qq.com", "password": "1",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 邮箱已注册: 不会走到发邮件
	resp = env.do(t, http.MethodPost, "/register", map[string]any{
		"email": "admin@qq.com", "password": "123456",
	})
	assert.Equal(t, g.ErrUserExist.Code(), resp.Code)
}

// 注册入口: 邮箱超长 / 格式不对要在建用户之前挡掉
func TestAuthRegisterValidatesEmail(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/register", (&UserAuth{}).Register)
	env.db.Create(&model.Role{Name: model.FrontUserRoleName, Label: "普通用户"})

	resp := env.do(t, http.MethodPost, "/register", map[string]any{
		"email": strings.Repeat("a", usernameMax+1), "password": "123456",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 开启邮箱验证时, 不是邮箱地址的直接拒绝: 验证邮件根本发不出去
	g.GetConfig().Captcha.SendEmail = true
	resp = env.do(t, http.MethodPost, "/register", map[string]any{
		"email": "not-an-email", "password": "123456",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	var count int64
	assert.Nil(t, env.db.Model(&model.UserAuth{}).Count(&count).Error)
	assert.Zero(t, count, "校验失败的注册不能建用户")
}

// Captcha.SendEmail 为 false 时不发邮件, 注册请求直接把用户建出来
func TestAuthRegisterWithoutEmail(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/register", (&UserAuth{}).Register)

	// 新的前台用户角色, 默认不带任何后台权限
	env.db.Create(&model.Role{Name: model.FrontUserRoleName, Label: "普通用户"})
	// 同时放一个 guest 角色: 以前的实现会把新用户挂到它上面(后台只读)
	env.db.Create(&model.Role{Name: "guest", Label: "游客"})

	resp := env.do(t, http.MethodPost, "/register", map[string]any{
		"email": "new@qq.com", "password": "123456",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var auth model.UserAuth
	assert.Nil(t, env.db.Where("username", "new@qq.com").First(&auth).Error)
	assert.True(t, utils.BcryptCheck("123456", auth.Password))

	// 注册用户只能拿到 user 角色, 不能继承 guest 的后台只读权限
	var roles []model.Role
	assert.Nil(t, env.db.Table("role").
		Joins("JOIN user_auth_role ON user_auth_role.role_id = role.id").
		Where("user_auth_role.user_auth_id = ?", auth.ID).
		Find(&roles).Error)
	assert.Len(t, roles, 1)
	assert.Equal(t, model.FrontUserRoleName, roles[0].Name)

	// 没有写入邮箱验证 token
	assert.Empty(t, env.mr.Keys())

	// 重复注册被挡住
	resp = env.do(t, http.MethodPost, "/register", map[string]any{
		"email": "new@qq.com", "password": "123456",
	})
	assert.Equal(t, g.ErrUserExist.Code(), resp.Code)
}

// 角色表里没有 user 角色时, 注册要明确失败, 而不是挂到一个不存在的 id 上
func TestAuthRegisterWithoutFrontRole(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/register", (&UserAuth{}).Register)

	resp := env.do(t, http.MethodPost, "/register", map[string]any{
		"email": "new@qq.com", "password": "123456",
	})
	assert.Equal(t, g.ErrDbOp.Code(), resp.Code)

	var count int64
	env.db.Model(&model.UserAuth{}).Count(&count)
	assert.Zero(t, count)
}

// 邮箱验证链接: info 由注册时写入 Redis, 命中后才真正创建用户
func TestAuthVerifyCode(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/verify", (&UserAuth{}).VerifyCode)

	env.db.Create(&model.Role{Name: model.FrontUserRoleName, Label: "普通用户"})

	info := pendingToken(t, env, "new@qq.com", "123456")

	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/verify?info="+info, nil))
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Body.String(), "注册成功")

	var auth model.UserAuth
	assert.Nil(t, env.db.Where("username", "new@qq.com").First(&auth).Error)
	assert.True(t, utils.BcryptCheck("123456", auth.Password))

	// info 用过即失效, 同一个链接不能重复注册
	w = httptest.NewRecorder()
	env.engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/verify?info="+info, nil))
	assert.Equal(t, http.StatusInternalServerError, w.Code)
	assert.Contains(t, w.Body.String(), "注册失败")
}

func TestAuthVerifyCodeWithoutInfo(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/verify", (&UserAuth{}).VerifyCode)

	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/verify", nil))
	assert.Equal(t, http.StatusInternalServerError, w.Code)
	assert.Contains(t, w.Body.String(), "注册失败")
}

// 建用户失败时不能把一次性链接消耗掉, 否则用户只能重新走一遍注册
func TestAuthVerifyCodeKeepsTokenWhenCreateFails(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/verify", (&UserAuth{}).VerifyCode)

	// 故意让 CreateNewUser 失败: 把 user_auth_role 表删掉
	assert.Nil(t, env.db.Migrator().DropTable(&model.UserAuthRole{}))

	info := pendingToken(t, env, "new@qq.com", "123456")

	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/verify?info="+info, nil))
	assert.Equal(t, http.StatusInternalServerError, w.Code)
	assert.Contains(t, w.Body.String(), "注册失败")

	// 链接还在, 修好问题之后重新点一次仍然有效
	pending, err := loadPendingRegistration(env.rdb, info)
	assert.Nil(t, err)
	assert.NotNil(t, pending, "建用户失败不应该消耗掉验证链接")

	// 并且不能留下半个用户
	var count int64
	assert.Nil(t, env.db.Model(&model.UserAuth{}).Count(&count).Error)
	assert.Zero(t, count)
	assert.Nil(t, env.db.Model(&model.UserInfo{}).Count(&count).Error)
	assert.Zero(t, count)
}

// 用户名不存在时也要做一次 bcrypt: 不然它几乎立刻返回, 靠耗时就能枚举用户名
func TestAuthLoginMissingUserTakesAsLongAsWrongPassword(t *testing.T) {
	withJWTConf(t)

	env := newTestEnv(t)
	env.engine.POST("/login", (&UserAuth{}).Login)
	createUser(t, env, "admin@qq.com", "管理员", "123456")

	minDuration := func(body func(i int) map[string]any) time.Duration {
		best := time.Hour
		for i := 0; i < 3; i++ {
			start := time.Now()
			resp := env.do(t, http.MethodPost, "/login", body(i))
			d := time.Since(start)
			assert.Equal(t, g.ErrLoginFail.Code(), resp.Code)
			if d < best {
				best = d
			}
		}
		return best
	}

	// 先各跑一次预热 (首次生成占位哈希的耗时不算)
	minDuration(func(i int) map[string]any {
		return map[string]any{"username": "warmup" + itoa(i) + "@qq.com", "password": "x"}
	})

	wrong := minDuration(func(int) map[string]any {
		return map[string]any{"username": "admin@qq.com", "password": "wrong"}
	})
	missing := minDuration(func(i int) map[string]any {
		return map[string]any{"username": "nobody" + itoa(i) + "@qq.com", "password": "wrong"}
	})
	assert.Greater(t, missing, wrong/3, "missing=%v wrong=%v", missing, wrong)
}

// 写一条待验证的注册, 返回链接里的 token
func pendingToken(t *testing.T, env *testEnv, username, password string) string {
	t.Helper()
	hash, err := utils.BcryptHash(password)
	assert.Nil(t, err)
	token, err := savePendingRegistration(env.rdb, username, hash, time.Minute)
	assert.Nil(t, err)
	return token
}

// 注册验证邮件: 链接和 Redis 里都不能出现明文密码 (base64 也不行); 密码里带 "|" 也能注册
func TestAuthRegisterLinkHasNoPassword(t *testing.T) {
	withEmailConf(t)

	var sentURL string
	old := sendMail
	sendMail = func(_ string, data *utils.EmailData) error {
		sentURL = string(data.URL)
		return nil
	}
	t.Cleanup(func() { sendMail = old })

	env := newTestEnv(t)
	env.engine.POST("/register", (&UserAuth{}).Register)
	env.engine.GET("/api/email/verify", (&UserAuth{}).VerifyCode)
	env.db.Create(&model.Role{Name: model.FrontUserRoleName, Label: "普通用户"})
	g.GetConfig().Captcha.SendEmail = true

	const password = "s3cret|pass"
	resp := env.do(t, http.MethodPost, "/register", map[string]any{"email": "new@qq.com", "password": password})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.NotEmpty(t, sentURL)

	// 原文、URL 编码、base64 解出来都不能有密码
	leaks := func(s string) bool {
		if strings.Contains(s, "s3cret") {
			return true
		}
		if unq, err := url.QueryUnescape(s); err == nil && strings.Contains(unq, "s3cret") {
			return true
		}
		for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.URLEncoding, base64.RawStdEncoding, base64.RawURLEncoding} {
			if b, err := enc.DecodeString(s); err == nil && strings.Contains(string(b), "s3cret") {
				return true
			}
		}
		return false
	}
	u, err := url.Parse(sentURL)
	assert.Nil(t, err)
	assert.False(t, leaks(sentURL), "验证链接里有密码: "+sentURL)
	assert.False(t, leaks(u.Query().Get("info")), "验证链接里有密码 (编码过)")
	for _, key := range env.mr.Keys() {
		assert.False(t, leaks(key), "Redis key 里有密码: "+key)
		if val, err := env.mr.Get(key); err == nil {
			assert.False(t, leaks(val), "Redis 里存了明文密码: "+key)
		}
	}

	// 点链接完成注册, 带 "|" 的密码可以登录
	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, u.RequestURI(), nil))
	assert.Contains(t, w.Body.String(), "注册成功")

	var auth model.UserAuth
	assert.Nil(t, env.db.Where("username", "new@qq.com").First(&auth).Error)
	assert.True(t, utils.BcryptCheck(password, auth.Password))
}

// 只有 session cookie、没有 token 的请求是匿名的: session 撤销不了,
// 以前改密码 / 退出 / 强制下线后, 拿旧 session cookie 还能当这个用户用 10 分钟
func TestCurrentUserAuthIgnoresSession(t *testing.T) {
	env := newTestEnv(t)
	user := createUser(t, env, "admin@qq.com", "管理员", "123456")

	env.engine.GET("/set-session", func(c *gin.Context) {
		s := sessions.Default(c)
		s.Set(g.CTX_USER_AUTH, user.ID)
		_ = s.Save()
		c.Status(http.StatusOK)
	})
	env.engine.GET("/whoami", func(c *gin.Context) {
		auth, err := CurrentUserAuth(c)
		if err != nil || auth == nil {
			c.String(http.StatusOK, "anonymous")
			return
		}
		c.String(http.StatusOK, auth.Username)
	})

	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/set-session", nil))
	cookies := w.Result().Cookies()
	assert.NotEmpty(t, cookies)

	req := httptest.NewRequest(http.MethodGet, "/whoami", nil)
	for _, ck := range cookies {
		req.AddCookie(ck)
	}
	w = httptest.NewRecorder()
	env.engine.ServeHTTP(w, req)
	assert.Equal(t, "anonymous", w.Body.String())
}

// user_info.email 列宽要和注册接口的 usernameMax 一致:
// 列宽 30 时, 31-50 位的合法邮箱在 MySQL 严格模式下插入失败
func TestUserInfoEmailColumnMatchesUsernameLimit(t *testing.T) {
	env := newTestEnv(t)

	cols, err := env.db.Migrator().ColumnTypes(&model.UserInfo{})
	assert.Nil(t, err)
	for _, col := range cols {
		if col.Name() != "email" {
			continue
		}
		length, ok := col.Length()
		assert.True(t, ok)
		assert.GreaterOrEqual(t, length, int64(usernameMax))
		return
	}
	t.Fatal("user_info.email 列不存在")
}

// 注册验证链接同样不能用请求 Host: 没配可信站点地址时不发信, 也不留待验证 token
func TestRegisterEmailVerifyRequiresTrustedSiteURL(t *testing.T) {
	withEmailConf(t)
	t.Setenv("SITE_URL", "")

	env := newTestEnv(t)
	env.engine.POST("/register", (&UserAuth{}).Register)
	g.GetConfig().Captcha.SendEmail = true

	resp := env.do(t, http.MethodPost, "/register", map[string]any{
		"email": "new@qq.com", "password": "123456",
	})
	assert.Equal(t, g.ErrSiteURLNotConfigured.Code(), resp.Code)
	assert.Zero(t, countKeysWithPrefix(env, g.REGISTER_VERIFY))
}

// MySQL 的 username 列不区分重音 / 大小写, "ádmin" 也能匹配到 admin;
// 失败计数必须按账号 id 落, 否则每个变体一份计数器, 5 次锁定就被绕过了
func TestLoginFailKeyUsesAccountID(t *testing.T) {
	auth := &model.UserAuth{Model: model.Model{ID: 7}}

	assert.Equal(t,
		loginFailKey(auth, "admin", "10.0.0.1"),
		loginFailKey(auth, "ádmin", "10.0.0.1"),
		"同一账号的变体必须落到同一个计数器")
	assert.NotEqual(t,
		loginFailKey(auth, "admin", "10.0.0.1"),
		loginFailKey(auth, "admin", "10.0.0.2"),
		"不同 IP 分开计数")
	assert.NotEqual(t,
		loginFailKey(auth, "admin", "10.0.0.1"),
		loginFailKey(nil, "admin", "10.0.0.1"),
		"账号存在与不存在用不同的 key 形式")

	// 账号不存在时也要把常见变体并到一起: 否则「变体 A 锁了之后变体 B 是否也锁」
	// 会随账号是否存在而不同, 等于给出用户名枚举接口
	assert.Equal(t,
		loginFailKey(nil, "admin", "10.0.0.1"),
		loginFailKey(nil, "ádmin", "10.0.0.1"))
	assert.Equal(t,
		loginFailKey(nil, "admin", "10.0.0.1"),
		loginFailKey(nil, "ａｄｍｉｎ", "10.0.0.1"),
		"全角字母也要并到一起")
	// 不同的名字仍然分开计数
	assert.NotEqual(t,
		loginFailKey(nil, "admin", "10.0.0.1"),
		loginFailKey(nil, "guest", "10.0.0.1"))
}
