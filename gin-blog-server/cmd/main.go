package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	ginblog "gin-blog/internal"
	g "gin-blog/internal/global"
	"gin-blog/internal/handle"
	"gin-blog/internal/middleware"
	"gin-blog/internal/model"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

// @title gin-vue-blog API
// @version 1.0
// @description gin-vue-blog 后端接口文档。业务状态码 0 表示成功, 其他表示失败, HTTP 状态码统一为 200
// @BasePath /api
// @securityDefinitions.apikey ApiKeyAuth
// @in header
// @name Authorization
func main() {
	configPath := flag.String("c", "../config.yml", "配置文件路径")
	flag.Parse()

	// 根据命令行参数读取配置文件, 其他变量的初始化依赖于配置文件对象
	conf := g.ReadConfig(*configPath)

	_ = ginblog.InitLogger(conf)
	db := ginblog.InitDatabase(conf)
	rdb := ginblog.InitRedis(conf)

	// release 模式下把仓库示例数据里带出来的默认密码清掉, 见 internal/security.go
	ginblog.HardenDefaultAccounts(db, conf)

	/*
		点赞数 / 浏览数 / 站点访问量 / 访客地域只在 Redis 里累加, 数据库没有对应字段。
		启动时把备份里有、Redis 里没有的补回去(见 internal/counter.go),
		这样清过 Redis 或换机器部署之后, 文章的点赞和阅读量不会归零。
	*/
	if err := ginblog.RestoreCounters(context.Background(), rdb, db); err != nil {
		slog.Error("从备份恢复计数失败", "err", err)
	}

	// 初始化 gin 服务
	gin.SetMode(conf.Server.Mode)
	r := gin.New()
	// 只信任配置里的代理网段: 之前是 "*", 访客随手加个 X-Real-IP 就能伪造来源 IP
	if err := r.SetTrustedProxies(conf.TrustedProxies()); err != nil {
		slog.Error("可信代理网段配置有误", "trusted-proxies", conf.TrustedProxies(), "err", err)
		os.Exit(1)
	}
	// 恢复中间件始终用自定义的: gin 自带的只会屏蔽 Authorization, 请求日志里的
	// Cookie(含 24 小时有效的登录 token)会原样写进 stderr, 拿到日志就能冒充用户;
	// 它 panic 时也只回一个空 body 的 500, 不是约定的 JSON 错误
	if conf.Server.Mode == "debug" {
		r.Use(gin.Logger(), middleware.Recovery(true))
	} else {
		r.Use(middleware.Recovery(true), middleware.Logger())
	}
	r.Use(middleware.CORS())
	// 请求体上限: 防止超大请求把内存/临时目录打满, 见 MaxBodyBytes
	r.Use(middleware.MaxBodySize(middleware.MaxBodyBytes))
	r.Use(middleware.WithGormDB(db))
	r.Use(middleware.WithRedisDB(rdb))
	r.Use(middleware.WithCookieStore(conf.Session.Name, conf.Session.Salt))
	ginblog.RegisterHandlers(r)

	// 使用本地文件上传, 需要静态文件服务, 使用七牛云不需要
	if conf.Upload.OssType == "local" {
		r.StaticFS(conf.Upload.Path, noDirListingFS{http.Dir(conf.Upload.StorePath)})
	}

	serverAddr, err := normalizeListenAddr(conf.Server.Port)
	if err != nil {
		slog.Error("监听地址配置有误", "server.port", conf.Server.Port, "err", err)
		os.Exit(1)
	}
	/*
		启动横幅不走日志: slog 的级别由配置控制 (部署用的 config.docker.yml 是 error),
		用 log/slog 输出会被直接丢掉, 容器起来后看不到监听地址。
	*/
	host, port, _ := net.SplitHostPort(serverAddr)
	if host == "" || host == "0.0.0.0" || host == "::" {
		fmt.Printf("Serving HTTP on (http://localhost:%s/) ... \n", port)
	} else {
		fmt.Printf("Serving HTTP on (http://%s/) ... \n", serverAddr)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// 定期把 Redis 计数抄一份进数据库, 进程被 kill -9 时最多丢这一个周期的增量
	go flushCountersPeriodically(ctx, rdb, db)
	// 操作日志 / 登录日志按天数清理, 不然这两张表会一直涨
	go pruneLogsPeriodically(ctx, db, conf.Server.LogRetentionDays)
	// 到点的定时文章转公开; 启动时先跑一次, 停机期间错过的排期也能补上
	go publishScheduledArticlesPeriodically(ctx, db)

	srv := &http.Server{
		Addr:    serverAddr,
		Handler: r,
		// 不加超时的话, 一个只发一半请求头的连接就能一直占着 goroutine。
		// nginx 前面还有一层, 但后端端口现在只绑本机, 本机/容器里也可能被扫。
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       60 * time.Second, // 够传完 10MB 的上传
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
	serveErr := make(chan error, 1)
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("HTTP 服务启动失败", "addr", serverAddr, "err", err)
			serveErr <- err
			stop()
		}
	}()

	<-ctx.Done()
	slog.Info("收到退出信号, 开始关闭")

	/*
		退出前再落一次库: 正常重启(docker restart / systemctl restart)走的都是 SIGTERM,
		不落这一次就会丢掉上个周期之后的所有点赞和浏览。
		用独立的 context: 上面那个已经被信号取消了, 拿它做 Redis 请求会立刻失败。
	*/
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err := ginblog.FlushCounters(shutdownCtx, rdb, db); err != nil {
		slog.Error("退出前落库计数失败", "err", err)
	}
	if err := srv.Shutdown(shutdownCtx); err != nil {
		slog.Error("关闭 HTTP 服务失败", "err", err)
		os.Exit(1)
	}
	// 监听失败(端口被占用、地址不可用等)不能以 0 退出: 进程管理器会当成
	// 正常结束, on-failure 之类的重启策略就不再拉起服务了
	select {
	case err := <-serveErr:
		slog.Error("HTTP 服务未能启动", "err", err)
		os.Exit(1)
	default:
	}
	slog.Info("已退出")
}

// 每 counterFlushInterval 落库一次
const counterFlushInterval = 10 * time.Minute

func flushCountersPeriodically(ctx context.Context, rdb *redis.Client, db *gorm.DB) {
	ticker := time.NewTicker(counterFlushInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			// 失败只告警: 备份写不进去不该影响正在跑的服务, 下个周期还会再试
			if err := ginblog.FlushCounters(ctx, rdb, db); err != nil {
				slog.Warn("定时落库计数失败", "err", err)
			}
		}
	}
}

// 日志清理周期: 保留天数是按天算的, 一天一次足够
const logPruneInterval = 24 * time.Hour

// 启动时先清一次 (常驻服务也许很久才重启), 之后每天一次; days <= 0 表示不清理
func pruneLogsPeriodically(ctx context.Context, db *gorm.DB, days int) {
	if days <= 0 {
		return
	}
	prune := func() {
		cutoff := time.Now().AddDate(0, 0, -days)
		n, err := model.PruneLogsBefore(db.WithContext(ctx), cutoff)
		if err != nil {
			slog.Warn("清理过期日志失败", "err", err)
			return
		}
		if n > 0 {
			slog.Info("已清理过期日志", "rows", n, "before", cutoff.Format(time.DateOnly))
		}
	}

	prune()
	ticker := time.NewTicker(logPruneInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			prune()
		}
	}
}

// 定时发布检查间隔: 到点后最多晚一个周期上线, 30 秒对博客足够
const scheduledPublishInterval = 30 * time.Second

func publishScheduledArticlesPeriodically(ctx context.Context, db *gorm.DB) {
	publish := func() {
		now := time.Now()
		n, err := model.PublishScheduledArticles(db.WithContext(ctx), now)
		// 成功才更新「最近执行时间」, 连续失败由告警规则按陈旧程度兜住
		handle.RecordScheduledPublishRun(now, n, err)
		if err != nil {
			// 失败只告警, 下个周期还会重试
			slog.Warn("定时发布文章失败", "err", err)
			return
		}
		if n > 0 {
			slog.Info("已发布定时文章", "rows", n)
		}
	}

	// 启动时先跑一次: 停机期间到点的文章不用再等一个周期
	publish()
	ticker := time.NewTicker(scheduledPublishInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			publish()
		}
	}
}

/*
上传目录的静态服务: 只放行文件, 目录请求按不存在处理

gin 的 Static() 用 OnlyFilesFS 去掉 Readdir 来「关闭目录列表」, 但它会先写 404
再交给 http.FileServer; FileServer 对目录仍会输出一份列表 HTML, 浏览器照样
显示文件名。这里在 Open 阶段直接拒绝目录, /public/uploaded/ 和 .thumbs/ 都不会
被列出来, 单个文件仍然正常访问。
*/
type noDirListingFS struct {
	fs http.FileSystem
}

func (n noDirListingFS) Open(name string) (http.File, error) {
	f, err := n.fs.Open(name)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	if info.IsDir() {
		_ = f.Close()
		return nil, os.ErrNotExist
	}
	return f, nil
}

/*
校验并规范化监听地址

配置里支持 ":8765"(所有网卡)、"0.0.0.0:8765"、"127.0.0.1:8765" 这几种写法。
空值或漏了冒号的 "8765" 会让 ListenAndServe 直接失败; 以前空值还会在打印
启动横幅时先 index out of range panic, 这里提前给出可读的错误。
*/
func normalizeListenAddr(addr string) (string, error) {
	addr = strings.TrimSpace(addr)
	if addr == "" {
		return "", errors.New("不能为空")
	}

	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return "", fmt.Errorf("格式应为 [host]:port, 例如 :8765: %w", err)
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return "", fmt.Errorf("端口 %q 不是 1-65535 的数字", port)
	}

	return addr, nil
}
