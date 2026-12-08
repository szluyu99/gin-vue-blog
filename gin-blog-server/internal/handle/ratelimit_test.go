package handle

import (
	"context"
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
