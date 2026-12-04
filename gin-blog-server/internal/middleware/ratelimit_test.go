package middleware

import (
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 同一 IP 超过窗口内的次数后被拦下, 其他 IP 不受影响
func TestRateLimitPerIP(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPost, "/comment", RateLimit("test-comment", 2, time.Minute))

	post := func(ip string) *string {
		w := e.request(http.MethodPost, "/api/comment", "{}", map[string]string{"X-Real-IP": ip})
		body := w.Body.String()
		return &body
	}

	// gin 测试环境默认信任代理, X-Real-IP 会作为 ClientIP
	first := post("1.2.3.4")
	assert.Contains(t, *first, `"code":0`)

	e.handlerRan = false
	second := post("1.2.3.4")
	assert.Contains(t, *second, `"code":0`)

	e.handlerRan = false
	third := post("1.2.3.4")
	assert.False(t, e.handlerRan, "第 3 次不应该进入 handler")
	assert.Contains(t, *third, `"code":1211`)

	// 换一个 IP 仍然可以访问
	e.handlerRan = false
	other := post("5.6.7.8")
	assert.True(t, e.handlerRan)
	assert.Contains(t, *other, `"code":0`)
}

// 计数窗口过期后重新放行
func TestRateLimitWindowExpires(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPost, "/login", RateLimit("test-login", 1, time.Minute))

	assert.Contains(t, e.request(http.MethodPost, "/api/login", "{}", nil).Body.String(), `"code":0`)
	e.handlerRan = false
	assert.Contains(t, e.request(http.MethodPost, "/api/login", "{}", nil).Body.String(), `"code":1211`)

	// miniredis 快进到下一个窗口
	e.mr.FastForward(time.Minute)
	e.handlerRan = false
	w := e.request(http.MethodPost, "/api/login", "{}", nil)
	assert.True(t, e.handlerRan)
	assert.Contains(t, w.Body.String(), `"code":0`)
}

// Redis 出错时放行: 限流不是可用性的单点
func TestRateLimitFailsOpen(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPost, "/message", RateLimit("test-message", 1, time.Minute))
	e.mr.Close()

	w := e.request(http.MethodPost, "/api/message", "{}", nil)
	assert.True(t, e.handlerRan)
	assert.Contains(t, w.Body.String(), `"code":0`)
}
