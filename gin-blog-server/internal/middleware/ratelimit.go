package middleware

import (
	"time"

	g "gin-blog/internal/global"
	"gin-blog/internal/handle"

	"github.com/gin-gonic/gin"
)

/*
按 IP 的固定窗口限流

注册、发评论、留言、点赞、上传这些写接口原来没有任何频率限制:
一个脚本就能刷出几万条评论。登录本身有"用户名 + IP"的失败锁定,
但换用户名、换 IP 也绕得过去, 所以登录入口也加一层按 IP 的限流。
*/

// RateLimit scope 区分不同接口的计数, window 内最多 limit 次, 计数逻辑见 handle.AllowRate
func RateLimit(scope string, limit int, window time.Duration) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !handle.AllowRate(c, scope, limit, window) {
			handle.ReturnError(c, g.ErrTooManyRequests, nil)
			return
		}
		c.Next()
	}
}
