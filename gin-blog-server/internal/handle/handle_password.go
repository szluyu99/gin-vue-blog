package handle

import (
	"errors"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"log/slog"
	"net/url"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

/*
找回密码

流程:
  1. 用户在前台填邮箱, POST /password/forgot
  2. 账号存在且未禁用时, 生成一次性 code 存 Redis (15 分钟), 发邮件
  3. 邮件里的链接打开前台的 /reset-password?code=xxx
  4. 前台 POST /password/reset {code, password} 改密码

安全上的取舍:
  - 无论账号是否存在都返回成功, 不让这个接口变成账号枚举器
  - 同一账号 60 秒内只发一封, 免得被人拿来轰炸邮箱
  - code 一次性使用; 改完密码撤销该用户已经签发的所有 token
  - 发信失败只记日志、对外仍然返回成功: 否则"已注册账号发信失败、未注册直接成功"
    也能被用来判断账号是否存在
*/

const (
	passwordResetTTL      = 15 * time.Minute
	passwordResetCooldown = time.Minute
	// 同一个账号每天最多收几封重置邮件
	passwordResetDailyLimit = 5
)

type ForgotPasswordReq struct {
	Email string `json:"email" binding:"required"`
}

type ResetPasswordReq struct {
	Code     string `json:"code" binding:"required"`
	Password string `json:"password" binding:"required,min=4,max=20"`
}

// 邮件服务是否配置完整; 没配置时直接告诉用户, 避免填了邮箱却永远收不到
func emailConfigured() bool {
	conf := g.GetConfig().Email
	return conf.From != "" && conf.SmtpUser != "" && conf.SmtpPass != "" && conf.Host != ""
}

// @Summary 申请重置密码
// @Description 给已注册邮箱发送一次性重置链接。无论账号是否存在都返回成功; 未配置邮件服务时返回 6105, 未配置 SITE_URL 等可信站点地址时返回 6107
// @Tags UserAuth
// @Accept json
// @Produce json
// @Param form body ForgotPasswordReq true "邮箱"
// @Success 0 {object} Response[any]
// @Router /password/forgot [post]
func (*UserAuth) ForgotPassword(c *gin.Context) {
	var req ForgotPasswordReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	if !emailConfigured() {
		ReturnError(c, g.ErrEmailNotConfigured, nil)
		return
	}
	// 邮件链接只能指向站点自己的地址: 没配 SITE_URL / 跨域白名单时宁可不发,
	// 也不能用请求的 Host 拼 (Host 可被伪造, 一次性 code 会被送到攻击者服务器)
	baseURL, ok := trustedSiteBaseURL()
	if !ok {
		ReturnError(c, g.ErrSiteURLNotConfigured, nil)
		return
	}

	email := utils.Format(req.Email)
	db, rdb := GetDB(c), GetRDB(c)

	auth, err := getUserAuthForReset(db, email)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	// 账号不存在 / 已禁用: 不发信, 但对外结果一样
	if auth == nil || auth.ID == 0 || auth.IsDisable {
		ReturnSuccess(c, nil)
		return
	}

	// 收件人用账号登记时保存的地址, 不用请求里输入的字符串:
	// 查询用的 collation 不区分重音/大小写, "ádmin@example.com" 也能匹配到
	// "admin@example.com", 但验证码不能发给请求方自己拼的变体地址
	email = auth.Username

	cooldownKey := g.PASSWORD_RESET_COOLDOWN + strconv.Itoa(auth.ID)
	sent, err := rdb.SetNX(rctx, cooldownKey, true, passwordResetCooldown).Result()
	if err != nil {
		ReturnError(c, g.ErrRedisOp, err)
		return
	}
	if !sent {
		ReturnSuccess(c, nil)
		return
	}

	// 每个账号每天最多发 5 封: 60 秒冷却只挡同一 IP 的连发, 换 IP 就能继续
	// 对同一个邮箱轰炸; 超限时和冷却一样静默返回成功, 不暴露账号是否存在
	if !AllowDailyUserQuota(c, "password-reset-mail", auth.ID, passwordResetDailyLimit) {
		slog.Info("找回密码邮件超过当天上限, 跳过发信", "user_id", auth.ID)
		ReturnSuccess(c, nil)
		return
	}

	code := utils.GetCode()
	if err := rdb.Set(rctx, g.PASSWORD_RESET+code, auth.ID, passwordResetTTL).Err(); err != nil {
		ReturnError(c, g.ErrRedisOp, err)
		return
	}

	resetURL := baseURL + "/reset-password?code=" + url.QueryEscape(code)
	// 后台发信: 同步发的话, 存在的账号要等 SMTP 往返 (几百毫秒到几秒), 不存在的立刻返回,
	// 响应内容一样也能靠耗时判断出邮箱有没有注册
	go func() {
		defer func() {
			if r := recover(); r != nil {
				slog.Error("发送重置密码邮件 panic", "err", r)
			}
		}()
		if err := sendMail(email, utils.GetResetPasswordEmailData(email, resetURL)); err != nil {
			slog.Error("发送重置密码邮件失败", "username", email, "err", err)
			// 这封信发不出去, 对应的 code 也不该留着占位
			rdb.Del(rctx, g.PASSWORD_RESET+code)
		}
	}()

	ReturnSuccess(c, nil)
}

// 发邮件 (重置密码、注册验证); 测试里替换成慢速 / 记录调用的实现
var sendMail = utils.SendEmail

// 按邮箱查账号; 测试里替换成固定账号, 用来验证"收件人用账号登记地址"的行为
// (SQLite 的大小写 / 重音比较和 MySQL 的 ci collation 不同, 没法直接造出匹配)
var getUserAuthForReset = model.GetUserAuthInfoByName

// @Summary 重置密码
// @Description 用邮件里的一次性 code 设置新密码, 成功后该用户已签发的 token 全部失效
// @Tags UserAuth
// @Accept json
// @Produce json
// @Param form body ResetPasswordReq true "code 与新密码"
// @Success 0 {object} Response[any]
// @Router /password/reset [post]
func (*UserAuth) ResetPassword(c *gin.Context) {
	var req ResetPasswordReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	db, rdb := GetDB(c), GetRDB(c)
	key := g.PASSWORD_RESET + req.Code

	uidStr, err := rdb.Get(rctx, key).Result()
	if errors.Is(err, redis.Nil) {
		ReturnError(c, g.ErrResetCodeInvalid, nil)
		return
	}
	if err != nil {
		ReturnError(c, g.ErrRedisOp, err)
		return
	}

	uid, err := strconv.Atoi(uidStr)
	if err != nil {
		rdb.Del(rctx, key)
		ReturnError(c, g.ErrResetCodeInvalid, nil)
		return
	}

	var auth model.UserAuth
	if err := db.First(&auth, uid).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			rdb.Del(rctx, key)
			ReturnError(c, g.ErrResetCodeInvalid, nil)
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if auth.IsDisable {
		rdb.Del(rctx, key)
		ReturnError(c, g.ErrUserDisabled, nil)
		return
	}

	hash, err := utils.BcryptHash(req.Password)
	if err != nil {
		ReturnError(c, g.FailResult, err)
		return
	}
	if err := model.UpdateUserPassword(db, uid, hash); err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 密码变了, 之前签发出去的 token 全部作废
	if err := model.RevokeTokens(db, uid); err != nil {
		slog.Error("重置密码后撤销 token 失败", "username", auth.Username, "err", err)
	}

	// 一次性: 用完就删; 冷却键也删掉, 万一新密码忘了还能马上再申请
	rdb.Del(rctx, key)
	rdb.Del(rctx, g.PASSWORD_RESET_COOLDOWN+uidStr)

	ReturnSuccess(c, nil)
}
