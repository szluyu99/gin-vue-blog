package handle

import (
	"context"
	"crypto/subtle"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"runtime"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type Metrics struct{}

// 进程启动时间, 给 process_uptime_seconds 用
var processStart = time.Now()

/*
定时发布任务的执行情况

gvb_scheduled_overdue 只能发现「有文章过点但没发」, 如果任务本身早就停了、
而下一篇文章排在一周后, 在下一篇文章过点之前都看不出来。记一个最近一次
成功执行的时间, 抓取时用 time() 减去它就是任务停了多少秒。
*/
var (
	scheduledJobLastRunUnix atomic.Int64
	scheduledJobPublished   atomic.Uint64
)

// RecordScheduledPublishRun 每轮定时发布任务结束后调用。失败时不更新
// 最近执行时间: 连续失败会让它的陈旧程度持续增长, 由告警规则兜住。
func RecordScheduledPublishRun(at time.Time, published int64, err error) {
	if err != nil {
		return
	}
	scheduledJobLastRunUnix.Store(at.Unix())
	if published > 0 {
		scheduledJobPublished.Add(uint64(published))
	}
}

// @Summary Prometheus 指标
// @Description 需要 Authorization: Bearer <metrics-token>; 未配置 metrics-token 时返回 404
// @Tags Metrics
// @Produce plain
// @Param Authorization header string true "Bearer <metrics-token>"
// @Success 200 {string} string "Prometheus 文本格式"
// @Failure 401 {string} string "token 错误"
// @Failure 404 {string} string "未配置 metrics-token"
// @Router /metrics [get]
/*
Prometheus 指标端点 (文本格式 0.0.4)

默认不开放: 配置里写了 server.metrics-token 才生效, 否则按 404 处理,
不暴露端口的存在。请求必须带 Authorization: Bearer <token>, 避免站点的
文章 / 评论数量被公开抓走。

指标都是抓取时现查的轻量 COUNT, 博客量级下没有问题; 数据库不通时
gvb_db_up 置 0, 端点本身仍返回 200, 让 Prometheus 能区分"进程挂了"
和"数据库挂了"。
*/
func (*Metrics) Serve(c *gin.Context) {
	token := g.Conf.MetricsToken()
	if token == "" {
		c.Status(http.StatusNotFound)
		return
	}
	auth := c.GetHeader("Authorization")
	want := "Bearer " + token
	if subtle.ConstantTimeCompare([]byte(auth), []byte(want)) != 1 {
		c.Header("WWW-Authenticate", "Bearer")
		c.Status(http.StatusUnauthorized)
		return
	}

	db := GetDB(c)
	dbUp := 0
	var dbErr error
	if sqlDB, err := db.DB(); err == nil {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
		defer cancel()
		dbErr = sqlDB.PingContext(ctx)
	}
	if dbErr == nil {
		dbUp = 1
	}

	c.Header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	c.Status(http.StatusOK)

	fmt.Fprintln(c.Writer, "# HELP gvb_up 1 表示进程存活")
	fmt.Fprintln(c.Writer, "# TYPE gvb_up gauge")
	fmt.Fprintln(c.Writer, "gvb_up 1")
	fmt.Fprintln(c.Writer, "# HELP gvb_db_up 数据库连通性 (1/0)")
	fmt.Fprintln(c.Writer, "# TYPE gvb_db_up gauge")
	fmt.Fprintf(c.Writer, "gvb_db_up %d\n", dbUp)

	if dbUp == 1 {
		writeCountMetric(c, db, "gvb_articles_total", "已公开且未删除的文章数", model.Article{},
			"status = ? AND is_delete = ?", model.STATUS_PUBLIC, false)
		writeCountMetric(c, db, "gvb_scheduled_articles", "等待到点发布的定时文章数", model.Article{},
			"status = ? AND is_delete = ?", model.STATUS_SCHEDULED, false)
		// 已到点却还没转公开: 正常应在 30 秒内清空, 持续大于 0 说明定时任务没跑。
		// 口径必须和任务一致 (排除回收站): 回收站里的定时文章永远不会被转公开,
		// 算进来会让告警一直响
		writeCountMetric(c, db, "gvb_scheduled_overdue", "已过定时发布时间但仍未公开的文章数", model.Article{},
			"status = ? AND is_delete = ? AND publish_at IS NOT NULL AND "+model.PublishAtDueExpr(db),
			model.STATUS_SCHEDULED, false, time.Now())
		var comments, users int64
		if err := db.Model(&model.Comment{}).Count(&comments).Error; err == nil {
			fmt.Fprintln(c.Writer, "# HELP gvb_comments_total 评论总数 (含待审核)")
			fmt.Fprintln(c.Writer, "# TYPE gvb_comments_total gauge")
			fmt.Fprintf(c.Writer, "gvb_comments_total %d\n", comments)
		}
		if err := db.Model(&model.UserAuth{}).Count(&users).Error; err == nil {
			fmt.Fprintln(c.Writer, "# HELP gvb_users_total 注册账号数")
			fmt.Fprintln(c.Writer, "# TYPE gvb_users_total gauge")
			fmt.Fprintf(c.Writer, "gvb_users_total %d\n", users)
		}
	}

	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	fmt.Fprintln(c.Writer, "# HELP process_uptime_seconds 进程启动以来的秒数")
	fmt.Fprintln(c.Writer, "# TYPE process_uptime_seconds counter")
	fmt.Fprintf(c.Writer, "process_uptime_seconds %.3f\n", time.Since(processStart).Seconds())
	fmt.Fprintln(c.Writer, "# HELP go_goroutines 当前 goroutine 数")
	fmt.Fprintln(c.Writer, "# TYPE go_goroutines gauge")
	fmt.Fprintf(c.Writer, "go_goroutines %d\n", runtime.NumGoroutine())
	fmt.Fprintln(c.Writer, "# HELP go_memstats_heap_alloc_bytes 堆上正在使用的内存")
	fmt.Fprintln(c.Writer, "# TYPE go_memstats_heap_alloc_bytes gauge")
	fmt.Fprintf(c.Writer, "go_memstats_heap_alloc_bytes %d\n", mem.HeapAlloc)
	fmt.Fprintln(c.Writer, "# HELP go_memstats_sys_bytes 进程向系统申请的内存")
	fmt.Fprintln(c.Writer, "# TYPE go_memstats_sys_bytes gauge")
	fmt.Fprintf(c.Writer, "go_memstats_sys_bytes %d\n", mem.Sys)
	fmt.Fprintln(c.Writer, "# HELP go_gc_cycles_total GC 完成次数")
	fmt.Fprintln(c.Writer, "# TYPE go_gc_cycles_total counter")
	fmt.Fprintf(c.Writer, "go_gc_cycles_total %d\n", mem.NumGC)

	// 定时任务最近一次成功执行的时间: 还没跑过时先不输出, 免得 time()-0 直接触发告警
	if last := scheduledJobLastRunUnix.Load(); last > 0 {
		fmt.Fprintln(c.Writer, "# HELP gvb_scheduled_job_last_run_timestamp_seconds 定时发布任务最近一次成功执行的时间")
		fmt.Fprintln(c.Writer, "# TYPE gvb_scheduled_job_last_run_timestamp_seconds gauge")
		fmt.Fprintf(c.Writer, "gvb_scheduled_job_last_run_timestamp_seconds %d\n", last)
	}
	fmt.Fprintln(c.Writer, "# HELP gvb_scheduled_published_total 定时发布任务累计转公开的文章数")
	fmt.Fprintln(c.Writer, "# TYPE gvb_scheduled_published_total counter")
	fmt.Fprintf(c.Writer, "gvb_scheduled_published_total %d\n", scheduledJobPublished.Load())

	// 请求数 / 延迟: 只有挂了 MetricsMiddleware (即配置了 token) 且已有请求时才有内容
	writeHTTPMetrics(c.Writer)
}

// 单条 COUNT 指标: 查询失败就整条跳过, 不影响其它指标
func writeCountMetric(c *gin.Context, db *gorm.DB, name, help string, m any, where string, args ...any) {
	var n int64
	if err := db.Model(m).Where(where, args...).Count(&n).Error; err != nil {
		return
	}
	fmt.Fprintf(c.Writer, "# HELP %s %s\n# TYPE %s gauge\n%s %d\n", name, help, name, name, n)
}
