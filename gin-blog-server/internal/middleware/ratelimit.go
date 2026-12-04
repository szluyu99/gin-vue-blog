package middleware

import (
	"fmt"
	"log/slog"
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

用 Redis 的 INCR + 过期时间实现固定窗口。多实例部署时天然共享计数。
Redis 不可用时放行并打告警 —— 限流不该让整个站点跟着挂掉。
*/
const rateLimitKeyPrefix = "gvb:rate:"

// RateLimit scope 区分不同接口的计数, window 内最多 limit 次
func RateLimit(scope string, limit int, window time.Duration) gin.HandlerFunc {
	seconds := int64(window.Seconds())
	if seconds <= 0 {
		seconds = 1
	}

	return func(c *gin.Context) {
		rdb := handle.GetRDB(c)
		if rdb == nil {
			c.Next()
			return
		}

		ctx := c.Request.Context()
		// 固定窗口: 用"当前时间 / 窗口长度"做分段, key 自然过期后重新计数
		bucket := time.Now().Unix() / seconds
		key := fmt.Sprintf("%s%s:%s:%d", rateLimitKeyPrefix, scope, c.ClientIP(), bucket)

		count, err := rdb.Incr(ctx, key).Result()
		if err != nil {
			slog.Warn("限流计数失败, 本次放行", "scope", scope, "err", err)
			c.Next()
			return
		}
		if count == 1 {
			// 第一次写入时设置过期时间, 窗口结束自动清掉
			rdb.Expire(ctx, key, window)
		}

		if count > int64(limit) {
			handle.ReturnError(c, g.ErrTooManyRequests, nil)
			return
		}
		c.Next()
	}
}
