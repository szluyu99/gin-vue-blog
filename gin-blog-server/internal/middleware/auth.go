package middleware

import (
	"errors"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/handle"
	"gin-blog/internal/model"
	"gin-blog/internal/utils/jwt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-contrib/sessions"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// 基于 JWT 的授权
//
// 无论接口是否允许匿名访问, 只要请求带了 Authorization 就会解析 token,
// 把用户挂到 gin context 与 session 上 —— 前台接口靠这一步识别当前用户。
// (之前资源表中没登记的接口会直接跳过解析, 前台的登录态只能依赖 session cookie,
// session 只有 10 分钟, 过期后发评论/上传头像都会莫名返回 TOKEN 不存在)
//
// requireLogin 为 true 时, 资源表中不存在的接口也必须携带有效 token,
// 仅跳过权限校验(fail closed)。后台接口必须用 true, 否则新增接口忘记
// 在资源表登记, 该接口就会完全无鉴权。
// 前台接口用 false: 大部分是匿名可读的, 只是顺便识别一下当前用户。
func JWTAuth(requireLogin bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		db := c.MustGet(g.CTX_DB).(*gorm.DB)

		// 系统管理的资源需要做验证, 没有加进来的不需要
		url, method := c.FullPath()[4:], c.Request.Method
		resource, err := model.GetResource(db, url, method)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			handle.ReturnError(c, g.ErrDbOp, err)
			return
		}
		registered := err == nil

		// 资源表中没登记的接口, 以及登记为匿名的接口, 都不做权限校验
		if !registered || resource.Anonymous {
			slog.Debug(fmt.Sprintf("[middleware-JWTAuth] resource: %s %s skip permission check", url, method))
			c.Set("skip_check", true)
		}

		// 是否必须携带有效 token:
		// 资源表中登记且非匿名的接口必须; 没登记的接口由 requireLogin 决定
		mustLogin := (registered && !resource.Anonymous) || (!registered && requireLogin)

		// 凭据来源: Authorization 头优先(脚本 / Swagger), 浏览器用登录时
		// 下发的 HttpOnly cookie —— token 不进 localStorage, XSS 读不到
		var tokenString string
		fromCookie := false
		authorization := c.Request.Header.Get("Authorization")
		if authorization != "" {
			// 带了头就必须是有效格式: `Bearer [tokenString]`
			parts := strings.Split(authorization, " ")
			if len(parts) != 2 || parts[0] != "Bearer" {
				handle.ReturnError(c, g.ErrTokenType, nil)
				return
			}
			tokenString = parts[1]
		} else if ck, err := c.Cookie(g.COOKIE_TOKEN); err == nil {
			tokenString = ck
			fromCookie = true
		}
		if tokenString == "" {
			if mustLogin {
				handle.ReturnError(c, g.ErrTokenNotExist, nil)
				return
			}
			// 匿名访问: 后续 handler 自己决定要不要用户信息
			slog.Debug("[middleware-JWTAuth] no token, continue as anonymous")
			return
		}

		// 凭证必须有效。无效时: 浏览器带来的 cookie 立即清掉 (HttpOnly, 前端
		// 删不了; 不清的话每个请求都会继续带上它, 连公共读接口都一直报
		// 「登录过期」, 直到 24 小时后自然过期); 需要登录的接口照旧返回具体
		// 错误; 公共接口降级成匿名继续, 前台 handler 需要身份时自己返回 1201,
		// 前端据此清登录态并引导重新登录
		claims, err := jwt.ParseToken(g.Conf.JWT.Secret, g.Conf.JWT.Issuer, tokenString)
		if err != nil {
			rejectInvalidToken(c, mustLogin, fromCookie, g.ErrTokenWrong, err)
			return
		}

		// 判断 token 已过期
		if time.Now().Unix() > claims.ExpiresAt.Unix() {
			rejectInvalidToken(c, mustLogin, fromCookie, g.ErrTokenRuntime, nil)
			return
		}

		user, err := model.GetUserAuthInfoById(db, claims.UserId)
		if err != nil {
			rejectInvalidToken(c, mustLogin, fromCookie, g.ErrUserNotExist, err)
			return
		}

		// 禁用是即时生效的: 只在登录时校验, 已经签发的 token 还能一直用到过期
		if user.IsDisable {
			rejectInvalidToken(c, mustLogin, fromCookie, g.ErrUserDisabled, nil)
			return
		}

		// token 版本对不上: 用户改过密码 / 退出过登录 / 被强制下线
		if claims.TokenVersion != user.TokenVersion {
			rejectInvalidToken(c, mustLogin, fromCookie, g.ErrTokenRevoked, nil)
			return
		}

		// session: 每次请求都刷新一次, 避免 10 分钟后失效
		session := sessions.Default(c)
		session.Set(g.CTX_USER_AUTH, claims.UserId)
		session.Save()

		// gin context
		c.Set(g.CTX_USER_AUTH, user)
	}
}

// rejectInvalidToken 处理无效凭据。
//
// 浏览器带来的坏 cookie 先清掉: HttpOnly 前端删不了, 不清的话它会跟着每个
// 请求一直发, 公共读接口也会一直按「登录过期」失败, 直到自然过期。
// 公共接口 (mustLogin=false) 降级成匿名继续, handler 需要身份时自己拦截;
// 需要登录的接口返回具体错误并中止请求。
func rejectInvalidToken(c *gin.Context, mustLogin, fromCookie bool, result g.Result, err error) {
	if fromCookie {
		clearTokenCookie(c)
	}
	if !mustLogin {
		slog.Debug("[middleware-JWTAuth] invalid token, continue as anonymous")
		return
	}
	handle.ReturnError(c, result, err)
}

// clearTokenCookie 让浏览器删掉登录 cookie; 属性与 handle.setTokenCookie 保持一致
func clearTokenCookie(c *gin.Context) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(g.COOKIE_TOKEN, "", -1, "/", "", cookieSecure(c), true)
}

// cookieSecure 与 handle 层写 cookie 时的 Secure 判定保持一致:
// 直接 TLS, 或反代声明 X-Forwarded-Proto=https, 或配置里开了 session.secure
func cookieSecure(c *gin.Context) bool {
	if c.Request.TLS != nil {
		return true
	}
	if c.GetHeader("X-Forwarded-Proto") == "https" {
		return true
	}
	return g.Conf.SessionSecure()
}

// 资源访问权限验证
func PermissionCheck() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetBool("skip_check") {
			c.Next()
			return
		}

		db := c.MustGet(g.CTX_DB).(*gorm.DB)
		auth, err := handle.CurrentUserAuth(c)
		if err != nil {
			handle.ReturnError(c, g.ErrUserNotExist, err)
			return
		}

		if auth.IsSuper {
			slog.Debug("[middleware-PermissionCheck]: super admin no need to check, pass!")
			c.Next()
			return
		}

		url := c.FullPath()[4:]
		method := c.Request.Method

		slog.Debug(fmt.Sprintf("[middleware-PermissionCheck] %v, %v, %v\n", auth.Username, url, method))
		// 任一角色拥有该资源即放行 (OR 语义):
		// 多角色时不能因为其中一个角色没有权限就拒绝, 否则多加一个弱角色反而会减少权限
		for _, role := range auth.Roles {
			// 被禁用的角色不参与鉴权, 否则后台的角色禁用开关只是改个字段, 权限照旧
			if role.IsDisable {
				slog.Debug(fmt.Sprintf("[middleware-PermissionCheck] role %v disabled, skip\n", role.Name))
				continue
			}
			slog.Debug(fmt.Sprintf("[middleware-PermissionCheck] %v\n", role.Name))
			pass, err := model.CheckRoleAuth(db, role.ID, url, method)
			if err != nil {
				handle.ReturnError(c, g.ErrDbOp, err)
				return
			}
			if pass {
				slog.Debug("[middleware-PermissionCheck]: pass")
				c.Next()
				return
			}
		}

		handle.ReturnError(c, g.ErrPermission, nil)
	}
}
