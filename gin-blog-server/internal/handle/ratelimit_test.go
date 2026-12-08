package handle

import (
	"net/http"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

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
