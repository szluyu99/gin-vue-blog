package handle

import (
	"errors"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"gin-blog/internal/utils/jwt"
	"log/slog"
	"net/http"
	"net/mail"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"

	"github.com/gin-contrib/sessions"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

type UserAuth struct{}

// username 列宽; 注册时用来当邮箱, 超长时 MySQL 直接报「数据库错误」。
// user_info.email 也按这个宽度建列 (varchar(50)), 31-50 位的合法邮箱才存得下
const usernameMax = 50

type LoginReq struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required"`
}

type RegisterReq struct {
	Username string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required,min=4,max=20"`
}

type LoginVO struct {
	model.UserInfo

	// 点赞 Set: 用于记录用户点赞过的文章, 评论
	ArticleLikeSet []string `json:"article_like_set"`
	CommentLikeSet []string `json:"comment_like_set"`
	Token          string   `json:"token"`
}

const (
	loginMaxFail    = 5                // 同一 用户名+IP 允许的连续失败次数
	loginFailWindow = 15 * time.Minute // 失败计数的有效期, 也就是达到上限后的冷却时长
)

// 是否已经达到失败上限
func loginLocked(rdb *redis.Client, failKey string) (bool, error) {
	fails, err := rdb.Get(rctx, failKey).Int()
	if errors.Is(err, redis.Nil) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return fails >= loginMaxFail, nil
}

// 记一次登录失败: 每次失败都会重置有效期, 也就是持续尝试会一直被锁住
func recordLoginFail(rdb *redis.Client, failKey string) {
	if err := rdb.Incr(rctx, failKey).Err(); err != nil {
		slog.Warn("累加登录失败次数出错", "err", err)
		return
	}
	if err := rdb.Expire(rctx, failKey, loginFailWindow).Err(); err != nil {
		slog.Warn("设置登录失败次数有效期出错", "err", err)
	}
}

// 记一条登录日志
//
// message 为空表示登录成功。失败时 userAuth 可能是 nil(用户不存在或被锁定),
// 这时只有请求里带的用户名可用。写日志失败不能影响登录本身, 只告警。
func saveLoginLog(c *gin.Context, db *gorm.DB, userAuth *model.UserAuth, username, nickname, message string) {
	ipAddress := utils.IP.GetIpAddress(c)

	log := model.LoginLog{
		Username:  username,
		IpAddress: ipAddress,
		IpSource:  utils.IP.GetIpSourceSimpleIdle(ipAddress),
		Status:    model.LOGIN_SUCCESS,
		Message:   message,
	}
	if message != "" {
		log.Status = model.LOGIN_FAIL
	}
	if userAuth != nil {
		log.UserId = userAuth.ID
	}
	// GetUserAuthInfoByName 没有 Preload UserInfo, 昵称只有成功路径上拿到 userInfo 后才有
	log.Nickname = nickname

	if err := model.AddLoginLog(db, &log); err != nil {
		slog.Warn("写登录日志失败", "username", username, "err", err)
	}
}

// 登录失败计数的 Redis key
//
// 账号存在时用账号 id: MySQL 的 username 列默认是 utf8mb4_0900_ai_ci,
// 不区分重音和大小写, "ádmin" / "a\u0301dmin" 都能匹配到 admin 这条记录。
// 如果按输入串计数, 每个变体都是一个新计数器, 同一账号+IP 的 5 次锁定就被绕过了。
//
// 用户名不存在时没有 id 可用, 用近似 ci collation 的规范形式: 否则「变体 A 失败 5 次
// 后变体 B 是否也被锁」会随账号是否存在而不同, 等于给出一个用户名枚举接口。
func loginFailKey(auth *model.UserAuth, username, ip string) string {
	if auth != nil && auth.ID != 0 {
		return g.LOGIN_FAIL + "id:" + strconv.Itoa(auth.ID) + "|" + ip
	}
	return g.LOGIN_FAIL + utils.MD5(canonicalLoginName(username)+"|"+ip)
}

// 近似 MySQL utf8mb4_0900_ai_ci 的规范形式:
// NFKD 兼容分解 (全角 / 连字 / 重音) → 去掉组合记号 → 小写。
// 只用在「账号不存在」的失败计数上, 不需要和数据库查询完全等价,
// 但要让常见变体落到同一个计数器。
func canonicalLoginName(name string) string {
	decomposed := norm.NFKD.String(name)
	var b strings.Builder
	for _, r := range decomposed {
		if unicode.Is(unicode.Mn, r) {
			continue
		}
		b.WriteRune(r)
	}
	return strings.ToLower(b.String())
}

// 用户名不存在时拿来比对的哈希, 让耗时和密码错误时一样; 首次用到时生成
var dummyPasswordHash = sync.OnceValue(func() string {
	h, err := utils.BcryptHash("gvb-dummy-password-for-timing")
	if err != nil {
		panic(err)
	}
	return h
})

// @Summary 登录
// @Description 用户名密码登录, 成功后返回 JWT Token; 同一 用户名+IP 连续失败 5 次后锁定 15 分钟
// @Tags UserAuth
// @Accept json
// @Produce json
// @Param form body LoginReq true "登录"
// @Success 0 {object} Response[LoginVO]
// @Router /login [post]
func (*UserAuth) Login(c *gin.Context) {
	var req LoginReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	// 注册 / 找回密码都把邮箱去空白并转小写后入库, 登录却按原样查:
	// 邮箱是登录账号, 从邮件客户端复制过来带前后空格 / 大小写不同时,
	// 明明密码正确也会报「用户名或密码错误」
	req.Username = utils.Format(req.Username)

	db := GetDB(c)
	rdb := GetRDB(c)

	// 先把账号查出来: 失败计数要按账号 id 落, 不能按请求里的输入串 (见 loginFailKey)
	userAuth, err := model.GetUserAuthInfoByName(db, req.Username)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 同一 账号+IP 连续失败太多次就先拒掉, 挡住暴力撞库
	failKey := loginFailKey(userAuth, req.Username, clientIP(c))
	if locked, err := loginLocked(rdb, failKey); err != nil {
		slog.Warn("读取登录失败次数出错, 本次跳过限制", "err", err)
	} else if locked {
		slog.Warn("登录失败次数过多, 暂时拒绝", "username", req.Username, "ip", clientIP(c))
		saveLoginLog(c, db, nil, req.Username, "", "登录失败次数过多")
		ReturnError(c, g.ErrLoginLocked, nil)
		return
	}

	if err != nil {
		// 不能返回"用户不存在", 否则错误码本身就是一个用户名枚举接口。
		// 也要照样做一次 bcrypt: 不然不存在的用户名几乎立刻返回, 靠耗时就能枚举
		utils.BcryptCheck(req.Password, dummyPasswordHash())
		recordLoginFail(rdb, failKey)
		saveLoginLog(c, db, nil, req.Username, "", "用户名或密码错误")
		ReturnError(c, g.ErrLoginFail, nil)
		return
	}

	// 检查密码是否正确
	if !utils.BcryptCheck(req.Password, userAuth.Password) {
		recordLoginFail(rdb, failKey)
		saveLoginLog(c, db, userAuth, req.Username, "", "用户名或密码错误")
		ReturnError(c, g.ErrLoginFail, nil)
		return
	}

	// 被禁用的账号不允许登录: 以前 is_disable 只有写入没有读取, 后台的禁用开关等于没生效
	if userAuth.IsDisable {
		saveLoginLog(c, db, userAuth, req.Username, "", "账号已被禁用")
		ReturnError(c, g.ErrUserDisabled, nil)
		return
	}

	// 登录成功, 清掉失败计数
	if err := rdb.Del(rctx, failKey).Err(); err != nil {
		slog.Warn("清理登录失败次数出错", "err", err)
	}

	// 获取 IP 相关信息: utils.IP 走 gin 的 ClientIP(), 只信任配置里的代理传来的 X-Forwarded-For
	ipAddress := utils.IP.GetIpAddress(c)
	ipSource := utils.IP.GetIpSourceSimpleIdle(ipAddress)

	// browser, os := "unknown", "unknown"
	// if userAgent := utils.IP.GetUserAgent(c); userAgent != nil {
	// 	browser = userAgent.Name + " " + userAgent.Version.String()
	// 	os = userAgent.OS + " " + userAgent.OSVersion.String()
	// }

	userInfo, err := model.GetUserInfoById(db, userAuth.UserInfoId)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			ReturnError(c, g.ErrUserNotExist, nil)
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	roleIds, err := model.GetRoleIdsByUserId(db, userAuth.ID)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 点赞集合只用于登录响应里的展示, 不是登录必需: Redis 运行期故障
	// (重启 / 主从切换) 时降级成空集合, 否则所有新登录都会被挡在门外
	articleLikeSet, err := rdb.SMembers(rctx, g.ARTICLE_USER_LIKE_SET+strconv.Itoa(userAuth.ID)).Result()
	if err != nil {
		slog.Warn("读取用户点赞集合失败, 按空集合登录", "username", userAuth.Username, "err", err)
		articleLikeSet = nil
	}
	commentLikeSet, err := rdb.SMembers(rctx, g.COMMENT_USER_LIKE_SET+strconv.Itoa(userAuth.ID)).Result()
	if err != nil {
		slog.Warn("读取用户评论点赞集合失败, 按空集合登录", "username", userAuth.Username, "err", err)
		commentLikeSet = nil
	}

	// 登录信息正确, 生成 Token

	// UUID 生成方法: ip + 浏览器信息 + 操作系统信息
	// uuid := utils.MD5(ipAddress + browser + os)
	conf := g.Conf.JWT
	token, err := jwt.GenToken(conf.Secret, conf.Issuer, int(conf.Expire), userAuth.ID, roleIds, userAuth.TokenVersion)
	if err != nil {
		ReturnError(c, g.ErrTokenCreate, err)
		return
	}

	// 浏览器端不再保存 token: 登录成功即下发 HttpOnly cookie (见 setTokenCookie)
	setTokenCookie(c, token)

	// 更新用户验证信息: ip 信息 + 上次登录时间
	err = model.UpdateUserLoginInfo(db, userAuth.ID, ipAddress, ipSource)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	slog.Info("用户登录成功: " + userAuth.Username)
	saveLoginLog(c, db, userAuth, req.Username, userInfo.Nickname, "")

	session := sessions.Default(c)
	session.Set(g.CTX_USER_AUTH, userAuth.ID)
	session.Save()

	// 删除 Redis 中的离线状态
	offlineKey := g.OFFLINE_USER + strconv.Itoa(userAuth.ID)
	rdb.Del(rctx, offlineKey).Result()

	ReturnSuccess(c, LoginVO{
		UserInfo: *userInfo,

		ArticleLikeSet: articleLikeSet,
		CommentLikeSet: commentLikeSet,
		Token:          token,
	})
}

// @Summary 退出登录
// @Description 清除 session 与 Redis 中的在线状态
// @Tags UserAuth
// @Produce json
// @Success 0 {object} Response[any]
// @Router /logout [post]
func (*UserAuth) Logout(c *gin.Context) {
	// 先取当前用户再清 context, 否则拿不到 user_auth_id, 没法撤销 token
	auth, _ := CurrentUserAuth(c)
	c.Set(g.CTX_USER_AUTH, nil)
	// 无论当前 token 是否有效, 退出都顺手把浏览器的 cookie 清掉
	clearTokenCookie(c)

	// 已经退出登录
	if auth == nil {
		ReturnSuccess(c, nil)
		return
	}

	session := sessions.Default(c)
	session.Delete(g.CTX_USER_AUTH)
	session.Save()

	// 让已经签发出去的 token 失效(包括别的设备上的)
	if err := model.RevokeTokens(GetDB(c), auth.ID); err != nil {
		slog.Error("退出登录时撤销 token 失败", "username", auth.Username, "err", err)
	}

	// 删除 Redis 中的在线状态
	rdb := GetRDB(c)
	onlineKey := g.ONLINE_USER + strconv.Itoa(auth.ID)
	rdb.Del(rctx, onlineKey)

	ReturnSuccess(c, nil)
}

// 完成注册功能
// 首先检查用户名是否存在，避免重复注册；其次把邮箱和密码哈希存进 Redis（链接只带随机 token），等待验证
// 在以下情况下会出错：1. 用户邮箱已经注册过 2.用户邮箱无效等原因导致的发送邮件失败
// @Summary 注册
// @Description 校验邮箱是否已注册; Captcha.SendEmail 为 false 时直接创建用户, 为 true 时发送验证邮件, 待验证后才创建
// @Tags UserAuth
// @Accept json
// @Produce json
// @Param form body RegisterReq true "注册"
// @Success 0 {object} Response[any]
// @Router /register [post]
func (*UserAuth) Register(c *gin.Context) {
	var regreq RegisterReq
	if err := c.ShouldBindJSON(&regreq); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	// 格式化用户名
	regreq.Username = utils.Format(regreq.Username)
	if regreq.Username == "" {
		ReturnError(c, g.ErrRequest, userErr("请输入邮箱"))
		return
	}
	// username 存在 varchar(50): 超长时 MySQL 报「数据库错误」, 前端也可能根本没校验长度
	if utf8.RuneCountInString(regreq.Username) > usernameMax {
		ReturnError(c, g.ErrRequest, userErr("邮箱太长了"))
		return
	}
	// 走邮箱验证时必须真的是个邮箱地址, 否则验证邮件发不出去, 用户卡在注册页
	if g.GetConfig().Captcha.SendEmail {
		addr, err := mail.ParseAddress(regreq.Username)
		if err != nil || addr.Address != regreq.Username {
			ReturnError(c, g.ErrRequest, userErr("邮箱格式不正确"))
			return
		}
	}

	// 检查用户名是否存在，避免重复注册
	auth, err := model.GetUserAuthInfoByName(GetDB(c), regreq.Username)
	if err != nil {
		var flag bool = false
		if errors.Is(err, gorm.ErrRecordNotFound) {
			flag = true
		}
		if !flag {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
	}

	if auth != nil {
		ReturnError(c, g.ErrUserExist, err)
		return
	}

	// Captcha.SendEmail 为 false 时不走邮箱验证, 直接建用户
	// 这个开关以前是死配置(定义了但没人读), 现在让它真正生效:
	// 本地开发和自部署不必配 SMTP 也能注册
	if !g.GetConfig().Captcha.SendEmail {
		if _, _, _, err := model.CreateNewUser(GetDB(c), regreq.Username, regreq.Password); err != nil {
			if errors.Is(err, model.ErrUsernameTaken) {
				ReturnError(c, g.ErrUserExist, err)
				return
			}
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		ReturnSuccess(c, nil)
		return
	}

	// 通过邮箱验证
	// 链接里只放随机 token, Redis 里存邮箱 + bcrypt 哈希, 明文密码不出这个函数
	// 链接域名只能用可信配置, 不能用请求 Host (可被伪造), 见 trustedSiteBaseURL
	baseURL, ok := trustedSiteBaseURL()
	if !ok {
		ReturnError(c, g.ErrSiteURLNotConfigured, nil)
		return
	}
	hash, err := utils.BcryptHash(regreq.Password)
	if err != nil {
		ReturnError(c, g.FailResult, err)
		return
	}
	token, err := savePendingRegistration(GetRDB(c), regreq.Username, hash, 15*time.Minute) // 15分钟过期
	if err != nil {
		ReturnError(c, g.ErrRedisOp, err)
		return
	}
	EmailData := utils.GetEmailData(regreq.Username, token, baseURL)
	err = sendMail(regreq.Username, EmailData)
	if err != nil {
		deletePendingRegistration(GetRDB(c), token)
		ReturnError(c, g.ErrSendEmail, err)
		return
	}

	ReturnSuccess(c, nil)
}

// 邮箱验证
// 当用户点击邮箱中的链接时，会携带 info（随机 token）向这个接口发送请求。
// 用 token 从 Redis 取出待验证的邮箱和密码哈希，取到则建用户完成注册
// 会在以下方面出错： 1. 发送信息中没有info 2. info不存在redis中(已过期) 3. 创造新用户失败
// @Summary 邮箱验证
// @Description 点击邮件中的链接完成注册, 返回 HTML 页面
// @Tags UserAuth
// @Produce html
// @Param info query string true "注册验证 token (邮件链接里带的随机串)"
// @Success 200 {string} string "注册结果页面"
// @Router /email/verify [get]
func (*UserAuth) VerifyCode(c *gin.Context) {
	var code string
	if code = c.Query("info"); code == "" {
		returnErrorPage(c)
		return
	}

	// 链接里的 token 对应 Redis 里待验证的注册信息
	pending, err := loadPendingRegistration(GetRDB(c), code)
	if err != nil || pending == nil {
		returnErrorPage(c)
		return
	}

	// 注册用户
	// 注意顺序: 以前是先 DeleteMailInfo 再建用户, 建用户失败这个一次性链接就废了,
	// 用户只能重新走一遍注册。改成建成功之后再删。
	_, _, _, err = model.CreateNewUserWithHash(GetDB(c), pending.Username, pending.Hash)
	if err != nil {
		returnErrorPage(c)
		return
	}

	// 删 token 失败最多导致链接可以重复点, 而重复点会被 CreateNewUser 里的查重挡住
	deletePendingRegistration(GetRDB(c), code)

	// 注册成功，返回成功页面
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(`
        <!DOCTYPE html>
        <html lang="zh-CN">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>注册成功</title>
            <style>
                body {
                    font-family: Arial, sans-serif;
                    background-color: #f4f4f4;
                    display: flex;
                    justify-content: center;
                    align-items: center;
                    height: 100vh;
                    margin: 0;
                }
                .container {
                    background-color: #fff;
                    padding: 20px;
                    border-radius: 8px;
                    box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
                    text-align: center;
                }
                h1 {
                    color: #5cb85c;
                }
                p {
                    color: #333;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <h1>注册成功</h1>
                <p>恭喜您，注册成功！</p>
            </div>
        </body>
        </html>
    `))
}

func returnErrorPage(c *gin.Context) {
	c.Data(http.StatusInternalServerError, "text/html; charset=utf-8", []byte(`
        <!DOCTYPE html>
        <html lang="zh-CN">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>注册失败</title>
            <style>
                body {
                    font-family: Arial, sans-serif;
                    background-color: #f4f4f4;
                    display: flex;
                    justify-content: center;
                    align-items: center;
                    height: 100vh;
                    margin: 0;
                }
                .container {
                    background-color: #fff;
                    padding: 20px;
                    border-radius: 8px;
                    box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
                    text-align: center;
                }
                h1 {
                    color: #d9534f;
                }
                p {
                    color: #333;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <h1>注册失败</h1>
                <p>请重试。</p>
            </div>
        </body>
        </html>
    `))
}

// setTokenCookie 把 JWT 写进 HttpOnly cookie。
// HttpOnly: 脚本读不到; SameSite=Lax: 第三方站点的 POST 不会带上它。
// Secure 只有在 https(含反代传来的 X-Forwarded-Proto)时才置位, 本地 http 调试仍可用。
func setTokenCookie(c *gin.Context, token string) {
	maxAge := int(g.Conf.JWT.Expire) * 3600
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(g.COOKIE_TOKEN, token, maxAge, "/", "", cookieSecure(c), true)
}

func clearTokenCookie(c *gin.Context) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(g.COOKIE_TOKEN, "", -1, "/", "", cookieSecure(c), true)
}

func cookieSecure(c *gin.Context) bool {
	if c.Request.TLS != nil {
		return true
	}
	if c.GetHeader("X-Forwarded-Proto") == "https" {
		return true
	}
	return g.Conf.SessionSecure()
}
