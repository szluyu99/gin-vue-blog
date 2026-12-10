package handle

import (
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	g "gin-blog/internal/global"

	"github.com/gin-gonic/gin"
)

/*
HTTP 请求指标

只在配置了 server.metrics-token 时启用: 未配置时不挂中间件, 日常请求没有
额外开销。挂了之后每个请求结束时在内存里累加一次, 抓取时一次性输出。

route 标签取 Gin 注册的路由模板 (c.FullPath()), 不是真实 URL。后者 /article/1
和 /article/2 每个 id 都会长出一条新序列, 爬虫扫一遍就能把 Prometheus 的
时间线打爆; 前者只有注册过的路由那么多种。没匹配到路由的请求统一记成
"unmatched", 同样是为了把 404 扫描的基数压到一档。
*/
const (
	unmatchedRoute = "unmatched"
	// 抓取本身不计入统计, 否则每抓一次就给自己抬一格
	metricsRoute = "/api/metrics"
)

// 延迟直方图的桶 (秒), 覆盖一次数据库查询到慢查询的常见区间
var latencyBuckets = []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10}

type routeKey struct {
	method string
	route  string
}

type httpRouteStats struct {
	countByStatus map[int]uint64
	// 与 latencyBuckets 一一对应, 存的是累计值 (<= 该桶的请求数)
	bucketCounts  []uint64
	sumSeconds    float64
	totalRequests uint64
}

var (
	httpStatsMu sync.Mutex
	httpStats   = map[routeKey]*httpRouteStats{}
)

// MetricsMiddleware 配置了 metrics-token 才返回中间件, 否则返回 nil 不挂载
func MetricsMiddleware() gin.HandlerFunc {
	if g.Conf.MetricsToken() == "" {
		return nil
	}
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		recordHTTPRequest(c, time.Since(start))
	}
}

func recordHTTPRequest(c *gin.Context, elapsed time.Duration) {
	route := c.FullPath()
	if route == "" {
		route = unmatchedRoute
	}
	if route == metricsRoute {
		return
	}

	key := routeKey{method: c.Request.Method, route: route}
	seconds := elapsed.Seconds()

	httpStatsMu.Lock()
	defer httpStatsMu.Unlock()
	st := httpStats[key]
	if st == nil {
		st = &httpRouteStats{
			countByStatus: make(map[int]uint64, 4),
			bucketCounts:  make([]uint64, len(latencyBuckets)),
		}
		httpStats[key] = st
	}
	st.totalRequests++
	st.countByStatus[c.Writer.Status()]++
	st.sumSeconds += seconds
	for i, upper := range latencyBuckets {
		if seconds <= upper {
			st.bucketCounts[i]++
		}
	}
}

type httpStatsSnapshot struct {
	key      routeKey
	statuses []int
	counts   []uint64
	buckets  []uint64
	sum      float64
	total    uint64
}

// collectHTTPStats 拷贝一份当前统计并按 (route, method) 排好序, 写输出和测试共用
func collectHTTPStats() []httpStatsSnapshot {
	httpStatsMu.Lock()
	snapshots := make([]httpStatsSnapshot, 0, len(httpStats))
	for key, st := range httpStats {
		snap := httpStatsSnapshot{
			key:     key,
			buckets: append([]uint64(nil), st.bucketCounts...),
			sum:     st.sumSeconds,
			total:   st.totalRequests,
		}
		for status, count := range st.countByStatus {
			snap.statuses = append(snap.statuses, status)
			snap.counts = append(snap.counts, count)
		}
		// 状态码按大小排, 输出顺序不随 map 遍历变化
		sort.Sort(statusSorter{snap.statuses, snap.counts})
		snapshots = append(snapshots, snap)
	}
	httpStatsMu.Unlock()

	sort.Slice(snapshots, func(i, j int) bool {
		if snapshots[i].key.route != snapshots[j].key.route {
			return snapshots[i].key.route < snapshots[j].key.route
		}
		return snapshots[i].key.method < snapshots[j].key.method
	})
	return snapshots
}

// writeHTTPMetrics 输出请求数与延迟直方图, 顺序固定, 方便对比两次抓取
func writeHTTPMetrics(w io.Writer) {
	snapshots := collectHTTPStats()
	if len(snapshots) == 0 {
		return
	}

	fmt.Fprintln(w, "# HELP gvb_http_requests_total HTTP 请求数 (按路由模板与状态码)")
	fmt.Fprintln(w, "# TYPE gvb_http_requests_total counter")
	for _, snap := range snapshots {
		method := labelValue(snap.key.method)
		route := labelValue(snap.key.route)
		for i, status := range snap.statuses {
			fmt.Fprintf(w, "gvb_http_requests_total{method=\"%s\",route=\"%s\",status=\"%d\"} %d\n",
				method, route, status, snap.counts[i])
		}
	}

	fmt.Fprintln(w, "# HELP gvb_http_request_duration_seconds HTTP 请求耗时 (秒)")
	fmt.Fprintln(w, "# TYPE gvb_http_request_duration_seconds histogram")
	for _, snap := range snapshots {
		labels := fmt.Sprintf("method=\"%s\",route=\"%s\"",
			labelValue(snap.key.method), labelValue(snap.key.route))
		for i, upper := range latencyBuckets {
			fmt.Fprintf(w, "gvb_http_request_duration_seconds_bucket{%s,le=\"%s\"} %d\n",
				labels, formatBucket(upper), snap.buckets[i])
		}
		// +Inf 桶和 _count 恒等, 单独补一行才是合法的直方图
		fmt.Fprintf(w, "gvb_http_request_duration_seconds_bucket{%s,le=\"+Inf\"} %d\n",
			labels, snap.total)
		fmt.Fprintf(w, "gvb_http_request_duration_seconds_sum{%s} %s\n",
			labels, formatFloat(snap.sum))
		fmt.Fprintf(w, "gvb_http_request_duration_seconds_count{%s} %d\n", labels, snap.total)
	}
}

type statusSorter struct {
	statuses []int
	counts   []uint64
}

func (s statusSorter) Len() int           { return len(s.statuses) }
func (s statusSorter) Less(i, j int) bool { return s.statuses[i] < s.statuses[j] }
func (s statusSorter) Swap(i, j int) {
	s.statuses[i], s.statuses[j] = s.statuses[j], s.statuses[i]
	s.counts[i], s.counts[j] = s.counts[j], s.counts[i]
}

// labelValue 按 Prometheus 文本格式转义标签值里的反斜杠 / 引号 / 换行
func labelValue(s string) string {
	return strings.NewReplacer(`\`, `\\`, "\n", `\n`, `"`, `\"`).Replace(s)
}

func formatBucket(v float64) string {
	return strconv.FormatFloat(v, 'g', -1, 64)
}

func formatFloat(v float64) string {
	return strconv.FormatFloat(v, 'f', -1, 64)
}

// resetHTTPStats 清空统计, 只给测试用
func resetHTTPStats() {
	httpStatsMu.Lock()
	httpStats = map[routeKey]*httpRouteStats{}
	httpStatsMu.Unlock()
}
