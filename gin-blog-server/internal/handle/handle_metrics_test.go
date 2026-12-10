package handle

import (
	"errors"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func newMetricsEnv(t *testing.T) *testEnv {
	t.Helper()
	env := newTestEnv(t)
	api := Metrics{}
	env.engine.GET("/metrics", api.Serve)
	return env
}

func scrapeMetrics(env *testEnv, auth string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, req)
	return w
}

// 没有配置 token 时端点按 404 处理, 不暴露它的存在
func TestMetricsDisabledWithoutToken(t *testing.T) {
	env := newMetricsEnv(t)
	old := g.Conf.Server.MetricsToken
	g.Conf.Server.MetricsToken = ""
	t.Cleanup(func() { g.Conf.Server.MetricsToken = old })

	w := scrapeMetrics(env, "")
	assert.Equal(t, http.StatusNotFound, w.Code)
}

// 配了 token 之后必须带对的 Bearer, 否则 401
func TestMetricsRequiresBearerToken(t *testing.T) {
	env := newMetricsEnv(t)
	old := g.Conf.Server.MetricsToken
	g.Conf.Server.MetricsToken = "s3cret-token"
	t.Cleanup(func() { g.Conf.Server.MetricsToken = old })

	w := scrapeMetrics(env, "")
	assert.Equal(t, http.StatusUnauthorized, w.Code)
	assert.Equal(t, "Bearer", w.Header().Get("WWW-Authenticate"))

	w = scrapeMetrics(env, "Bearer wrong")
	assert.Equal(t, http.StatusUnauthorized, w.Code)

	w = scrapeMetrics(env, "s3cret-token")
	assert.Equal(t, http.StatusUnauthorized, w.Code, "裸 token 不算")
}

// 定时任务指标: 没跑过时只有累计数; 成功后记录时间; 失败不更新, 连续失败
// 会表现为时间戳不前进, 由告警规则兜住
func TestMetricsScheduledJobState(t *testing.T) {
	env := newMetricsEnv(t)
	old := g.Conf.Server.MetricsToken
	g.Conf.Server.MetricsToken = "s3cret-token"
	t.Cleanup(func() { g.Conf.Server.MetricsToken = old })
	scheduledJobLastRunUnix.Store(0)
	scheduledJobPublished.Store(0)
	t.Cleanup(func() {
		scheduledJobLastRunUnix.Store(0)
		scheduledJobPublished.Store(0)
	})

	body := scrapeMetrics(env, "Bearer s3cret-token").Body.String()
	assert.Contains(t, body, "gvb_scheduled_published_total 0")
	// 还没执行过, 不能输出一个 0 让 time()-0 直接触发陈旧告警
	assert.NotContains(t, body, "gvb_scheduled_job_last_run_timestamp_seconds ")

	runAt := time.Now().Add(-time.Minute).Truncate(time.Second)
	RecordScheduledPublishRun(runAt, 2, nil)
	body = scrapeMetrics(env, "Bearer s3cret-token").Body.String()
	assert.Contains(t, body, fmt.Sprintf("gvb_scheduled_job_last_run_timestamp_seconds %d", runAt.Unix()))
	assert.Contains(t, body, "gvb_scheduled_published_total 2")

	// 失败的那一轮不推进时间戳, 也不加累计数
	RecordScheduledPublishRun(time.Now(), 5, errors.New("db down"))
	body = scrapeMetrics(env, "Bearer s3cret-token").Body.String()
	assert.Contains(t, body, fmt.Sprintf("gvb_scheduled_job_last_run_timestamp_seconds %d", runAt.Unix()))
	assert.Contains(t, body, "gvb_scheduled_published_total 2")
}

// 正常抓取: 基础指标 + 文章 / 定时文章计数 + 运行时指标
func TestMetricsContent(t *testing.T) {
	env := newMetricsEnv(t)
	old := g.Conf.Server.MetricsToken
	g.Conf.Server.MetricsToken = "s3cret-token"
	t.Cleanup(func() { g.Conf.Server.MetricsToken = old })

	assert.Nil(t, env.db.Create(&model.Article{Title: "公开", Status: model.STATUS_PUBLIC}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "定时", Status: model.STATUS_SCHEDULED}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "草稿", Status: model.STATUS_DRAFT}).Error)
	// 已过点还没转公开: 指标应为 1, 用来给「定时任务没跑」告警
	overdue := time.Now().Add(-time.Minute)
	assert.Nil(t, env.db.Create(&model.Article{
		Title: "过点未发", Status: model.STATUS_SCHEDULED, PublishAt: &overdue,
	}).Error)
	// 回收站里的定时文章永远不会被转公开, 不能算进待发布 / 过点未发
	assert.Nil(t, env.db.Create(&model.Article{
		Title: "回收站的定时", Status: model.STATUS_SCHEDULED, PublishAt: &overdue, IsDelete: true,
	}).Error)

	w := scrapeMetrics(env, "Bearer s3cret-token")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/plain")

	body := w.Body.String()
	// 未配置 Redis 的端口也不应影响指标输出
	for _, want := range []string{
		"gvb_up 1",
		"gvb_db_up 1",
		"gvb_articles_total 1",
		"gvb_scheduled_articles 2",
		"gvb_scheduled_overdue 1",
		"go_goroutines ",
		"go_memstats_heap_alloc_bytes ",
		"process_uptime_seconds ",
	} {
		assert.True(t, strings.Contains(body, want), "指标缺少 %q:\n%s", want, body)
	}
}
