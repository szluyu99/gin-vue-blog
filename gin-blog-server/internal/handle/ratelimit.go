package handle

import (
	"fmt"
	"log/slog"
	"time"

	"github.com/gin-gonic/gin"
)

const rateLimitKeyPrefix = "gvb:rate:"

/*
按 IP 的固定窗口计数: 本次请求算进 scope 的配额后, 是否仍在 limit 之内

middleware.RateLimit 用它拦整条路由; 只想限制某个分支的 handler
(比如缩略图只限制「现生成」, 命中缓存不限) 直接调这个函数。
用 Redis 的 INCR + 过期时间实现, 多实例部署时天然共享计数。
Redis 不可用时放行并打告警 —— 限流不该让整个站点跟着挂掉。
*/
func AllowRate(c *gin.Context, scope string, limit int, window time.Duration) bool {
	rdb := GetRDB(c)
	if rdb == nil {
		return true
	}
	seconds := int64(window.Seconds())
	if seconds <= 0 {
		seconds = 1
	}

	ctx := c.Request.Context()
	// 固定窗口: 用"当前时间 / 窗口长度"做分段, key 自然过期后重新计数
	bucket := time.Now().Unix() / seconds
	key := fmt.Sprintf("%s%s:%s:%d", rateLimitKeyPrefix, scope, c.ClientIP(), bucket)

	count, err := rdb.Incr(ctx, key).Result()
	if err != nil {
		slog.Warn("限流计数失败, 本次放行", "scope", scope, "err", err)
		return true
	}
	if count == 1 {
		// 第一次写入时设置过期时间, 窗口结束自动清掉
		rdb.Expire(ctx, key, window)
	}
	return count <= int64(limit)
}
