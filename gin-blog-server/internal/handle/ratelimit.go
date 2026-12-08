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
	return allowQuota(c, scope, c.ClientIP(), limit, window)
}

/*
按用户的固定窗口配额: 和 AllowRate 一样, 只是按登录用户而不是 IP 计数

换 IP 绕不过去, 适合「一个账号一天最多能做多少次」这类限制。
*/
func AllowUserQuota(c *gin.Context, scope string, userId, limit int, window time.Duration) bool {
	return allowQuota(c, scope, fmt.Sprintf("user:%d", userId), limit, window)
}

/*
按一对主体的固定窗口配额, 例如「谁给谁发邮件」

只按接收者限会误伤热门作者, 只按发送者限又挡不住换账号;
按 (接收者, 触发者) 这一对计数, 同一对在窗口内最多发 limit 次。
*/
func AllowPairQuota(c *gin.Context, scope string, first, second, limit int, window time.Duration) bool {
	return allowQuota(c, scope, fmt.Sprintf("pair:%d:%d", first, second), limit, window)
}

// allowQuota 是上面三个配额函数的共同实现, subject 决定按什么维度计数
func allowQuota(c *gin.Context, scope, subject string, limit int, window time.Duration) bool {
	rdb := GetRDB(c)
	if rdb == nil {
		return true
	}
	seconds := int64(window.Seconds())
	if seconds <= 0 {
		seconds = 1
	}

	// 用后台 context 而不是 c.Request.Context(): 客户端断开连接时 net/http
	// 会取消请求 context, INCR 立刻返回 context.Canceled, 这里就会按「Redis
	// 不可用」放行 —— 但 handler 的数据库写入并不依赖请求 context, 照样会执行。
	// 等于关闭连接就能绕过所有限流。其余计数(cache.go 里的 rctx)也是这么做的
	ctx := rctx
	// 固定窗口: 用"当前时间 / 窗口长度"做分段, key 自然过期后重新计数
	bucket := time.Now().Unix() / seconds
	key := fmt.Sprintf("%s%s:%s:%d", rateLimitKeyPrefix, scope, subject, bucket)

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
