package handle

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

// 客户端连上就断开时 net/http 会取消请求 context; 限流计数不能跟着失败,
// 否则 INCR 返回 context.Canceled 被当成「Redis 不可用」而放行, 关闭连接
// 就能绕过所有配额 (handler 的数据库写入并不依赖请求 context)
func TestAllowRateCountsAfterClientDisconnects(t *testing.T) {
	env := newTestEnv(t)

	var got []bool
	env.engine.GET("/quota", func(c *gin.Context) {
		ctx, cancel := context.WithCancel(c.Request.Context())
		cancel() // 模拟客户端断开
		c.Request = c.Request.WithContext(ctx)
		got = append(got, AllowRate(c, "disconnect", 1, time.Hour))
		c.JSON(http.StatusOK, gin.H{})
	})

	env.do(t, http.MethodGet, "/quota", nil)
	env.do(t, http.MethodGet, "/quota", nil)
	assert.Equal(t, []bool{true, false}, got)
}

// 按一对主体计数: 同一对在窗口内只放行一次, 换第二个人不影响
func TestAllowPairQuota(t *testing.T) {
	env := newTestEnv(t)

	var got []bool
	env.engine.GET("/pair", func(c *gin.Context) {
		got = append(got, AllowPairQuota(c, "test-pair", 1, 2, 1, time.Hour))
		c.JSON(http.StatusOK, gin.H{})
	})
	env.engine.GET("/other", func(c *gin.Context) {
		got = append(got, AllowPairQuota(c, "test-pair", 1, 3, 1, time.Hour))
		c.JSON(http.StatusOK, gin.H{})
	})

	env.do(t, http.MethodGet, "/pair", nil)
	env.do(t, http.MethodGet, "/pair", nil)
	assert.Equal(t, []bool{true, false}, got)

	env.do(t, http.MethodGet, "/other", nil)
	assert.Equal(t, []bool{true, false, true}, got)
}

// 「每天」的配额要按服务器本地时区的 0 点换天。直接拿 Unix 时间戳除 24h
// 得到的是 UTC 0 点, 在东八区相当于早上 8 点, 额度会在莫名其妙的时间重置
func TestAllowDailyQuotaResetsAtLocalMidnight(t *testing.T) {
	env := newTestEnv(t)

	// 固定东八区: UTC 0 点 = 本地 8 点
	cst := time.FixedZone("CST", 8*3600)
	now := time.Date(2026, 1, 1, 7, 50, 0, 0, cst) // UTC 2025-12-31 23:50
	old := nowFunc
	nowFunc = func() time.Time { return now }
	t.Cleanup(func() { nowFunc = old })

	var got []bool
	env.engine.GET("/daily", func(c *gin.Context) {
		got = append(got, AllowDailyUserQuota(c, "daily-test", 7, 1))
		c.JSON(http.StatusOK, gin.H{})
	})

	env.do(t, http.MethodGet, "/daily", nil)
	assert.Equal(t, []bool{true}, got)

	// key 应该在本地 0 点就过期, 而不是从第一次计数开始算满 24 小时
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, cst)
	key := fmt.Sprintf("%sdaily-test:user:7:%d", rateLimitKeyPrefix, start.Unix())
	assert.Equal(t, start.AddDate(0, 0, 1).Sub(now), env.mr.TTL(key))

	// 跨过 UTC 0 点(本地 8 点)不换天
	now = time.Date(2026, 1, 1, 8, 10, 0, 0, cst)
	env.do(t, http.MethodGet, "/daily", nil)
	assert.Equal(t, []bool{true, false}, got)

	now = time.Date(2026, 1, 1, 23, 59, 0, 0, cst)
	env.do(t, http.MethodGet, "/daily", nil)
	assert.Equal(t, []bool{true, false, false}, got)

	// 本地 0 点之后重新计数
	now = time.Date(2026, 1, 2, 0, 1, 0, 0, cst)
	env.do(t, http.MethodGet, "/daily", nil)
	assert.Equal(t, []bool{true, false, false, true}, got)
}
