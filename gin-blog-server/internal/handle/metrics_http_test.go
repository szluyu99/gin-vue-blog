package handle

import (
	g "gin-blog/internal/global"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func withMetricsToken(t *testing.T, token string) {
	t.Helper()
	old := g.Conf.Server.MetricsToken
	g.Conf.Server.MetricsToken = token
	t.Cleanup(func() { g.Conf.Server.MetricsToken = old })
}

func newHTTPMetricsEnv(t *testing.T) *testEnv {
	t.Helper()
	env := newTestEnv(t)
	withMetricsToken(t, "s3cret-token")
	resetHTTPStats()
	t.Cleanup(resetHTTPStats)

	env.engine.Use(MetricsMiddleware())
	env.engine.GET("/api/items/:id", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"id": c.Param("id")})
	})
	env.engine.GET("/api/boom", func(c *gin.Context) {
		c.Status(http.StatusInternalServerError)
	})
	env.engine.GET("/api/metrics", (&Metrics{}).Serve)
	return env
}

func getPath(env *testEnv, path, auth string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, req)
	return w
}

// 没配 token 时不挂中间件, 日常请求没有额外开销
func TestMetricsMiddlewareDisabledWithoutToken(t *testing.T) {
	env := newTestEnv(t)
	withMetricsToken(t, "")
	resetHTTPStats()

	assert.Nil(t, MetricsMiddleware())

	env.engine.GET("/api/plain", func(c *gin.Context) { c.Status(http.StatusOK) })
	getPath(env, "/api/plain", "")
	assert.Empty(t, collectHTTPStats(), "没有挂中间件时不应记录任何请求")
}

// 请求数 / 延迟按路由模板聚合, 抓取本身不计入
func TestMetricsMiddlewareRecordsRequests(t *testing.T) {
	env := newHTTPMetricsEnv(t)

	assert.Equal(t, http.StatusOK, getPath(env, "/api/items/1", "").Code)
	assert.Equal(t, http.StatusOK, getPath(env, "/api/items/2", "").Code)
	assert.Equal(t, http.StatusInternalServerError, getPath(env, "/api/boom", "").Code)
	assert.Equal(t, http.StatusNotFound, getPath(env, "/api/no-such-route", "").Code)

	w := getPath(env, "/api/metrics", "Bearer s3cret-token")
	assert.Equal(t, http.StatusOK, w.Code)
	body := w.Body.String()

	for _, want := range []string{
		`gvb_http_requests_total{method="GET",route="/api/items/:id",status="200"} 2`,
		`gvb_http_requests_total{method="GET",route="/api/boom",status="500"} 1`,
		// 没匹配到路由的一律归到 unmatched, 不按真实 URL 生成新序列
		`gvb_http_requests_total{method="GET",route="unmatched",status="404"} 1`,
		`gvb_http_request_duration_seconds_bucket{method="GET",route="/api/items/:id",le="+Inf"} 2`,
		`gvb_http_request_duration_seconds_count{method="GET",route="/api/items/:id"} 2`,
		`gvb_http_request_duration_seconds_sum{method="GET",route="/api/items/:id"} `,
	} {
		assert.True(t, strings.Contains(body, want), "指标缺少 %q:\n%s", want, body)
	}

	// 抓取自己不能出现在统计里, 否则抓得越勤数字越大。
	// 本次抓取的统计要等本次响应写完才记上, 得抓第二次才看得出上一次有没有被记
	body = getPath(env, "/api/metrics", "Bearer s3cret-token").Body.String()
	assert.NotContains(t, body, `route="/api/metrics"`)
	// 404 扫描路径不能以真实 URL 形式泄漏到序列里
	assert.NotContains(t, body, "/api/no-such-route")
}

// 直方图的桶必须单调不减, 否则 histogram_quantile 算出来是错的
func TestMetricsHistogramBucketsMonotonic(t *testing.T) {
	env := newHTTPMetricsEnv(t)
	getPath(env, "/api/items/1", "")

	var found *httpStatsSnapshot
	snapshots := collectHTTPStats()
	for i := range snapshots {
		if snapshots[i].key == (routeKey{method: http.MethodGet, route: "/api/items/:id"}) {
			found = &snapshots[i]
		}
	}
	if assert.NotNil(t, found) {
		for i := 1; i < len(found.buckets); i++ {
			assert.GreaterOrEqual(t, found.buckets[i], found.buckets[i-1])
		}
		assert.Equal(t, uint64(1), found.total)
	}
}

// 标签值里的引号和反斜杠必须转义, 否则整行解析失败
func TestLabelValueEscaping(t *testing.T) {
	assert.Equal(t, `a\"b`, labelValue(`a"b`))
	assert.Equal(t, `a\\b`, labelValue(`a\b`))
	assert.Equal(t, `a\nb`, labelValue("a\nb"))
}
