package ginblog

import (
	"context"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/redis/go-redis/v9"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"gorm.io/gorm/schema"
)

// 根据配置文件初始化 slog 日志
func InitLogger(conf *g.Config) *slog.Logger {
	var level slog.Level
	switch conf.Log.Level {
	case "debug":
		level = slog.LevelDebug
	case "info":
		level = slog.LevelInfo
	case "warn":
		level = slog.LevelWarn
	case "error":
		level = slog.LevelError
	default:
		level = slog.LevelInfo
	}

	option := &slog.HandlerOptions{
		AddSource: false, // TODO: 外层
		Level:     level,
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if a.Key == slog.TimeKey {
				if t, ok := a.Value.Any().(time.Time); ok {
					a.Value = slog.StringValue(t.Format(time.DateTime))
				}
			}
			return a
		},
	}

	var handler slog.Handler
	switch conf.Log.Format {
	case "json":
		handler = slog.NewJSONHandler(os.Stdout, option)
	case "text":
		fallthrough
	default:
		handler = slog.NewTextHandler(os.Stdout, option)
	}

	logger := slog.New(handler)
	slog.SetDefault(logger)
	return logger
}

/*
SQLite 连接串补上 busy_timeout / WAL

SQLite 默认不允许并发写: 两个请求同时写会直接报 "database is locked"。
busy_timeout 让写操作等锁而不是立即失败, WAL 把读写分开(读不阻塞写)。

参数只能挂在 URI 的 query 上: 相对路径 "gvb.db?..." 恰好能被驱动识别,
绝对路径会被当成文件名, 所以补 "file:" 前缀。已有 query 时必须用 & 续接:
"file:gvb.db?cache=shared?_pragma=..." 会让驱动把 cache 解析成
"shared?_pragma=busy_timeout(5000)", busy_timeout 静默丢失, 并发写又回到
database is locked。内存库不加。
*/
func sqliteDSN(dsn string) string {
	if strings.Contains(dsn, "_pragma=") || strings.Contains(dsn, ":memory:") {
		return dsn
	}
	pragmas := "_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)"
	sep := "?"
	if strings.Contains(dsn, "?") {
		sep = "&"
	}
	if strings.HasPrefix(dsn, "file:") {
		return dsn + sep + pragmas
	}
	return "file:" + dsn + sep + pragmas
}

// 根据配置文件初始化数据库
func InitDatabase(conf *g.Config) *gorm.DB {
	dbtype := conf.DbType()
	dsn := conf.DbDSN()

	if dbtype == "sqlite" {
		dsn = sqliteDSN(dsn)
	}

	var db *gorm.DB
	var err error

	var level logger.LogLevel
	switch conf.Server.DbLogMode {
	case "silent":
		level = logger.Silent
	case "info":
		level = logger.Info
	case "warn":
		level = logger.Warn
	case "error":
		fallthrough
	default:
		level = logger.Error
	}

	config := &gorm.Config{
		Logger:                                   logger.Default.LogMode(level),
		DisableForeignKeyConstraintWhenMigrating: true, // 禁用外键约束
		SkipDefaultTransaction:                   true, // 禁用默认事务（提高运行速度）
		NamingStrategy: schema.NamingStrategy{
			SingularTable: true, // 单数表名
		},
	}

	switch dbtype {
	case "mysql":
		db, err = gorm.Open(mysql.Open(dsn), config)
	case "sqlite":
		db, err = gorm.Open(sqlite.Open(dsn), config)
	default:
		fatal("不支持的数据库类型: " + dbtype)
	}

	if err != nil {
		fatal("数据库连接失败", "err", err)
	}
	// MySQL 的 DSN 里带着明文密码, 以前原样打到启动日志 (docker logs 谁都能看), 这里抹掉
	slog.Info("数据库连接成功", "type", dbtype, "dsn", redactDSN(dsn))

	if dbtype == "mysql" {
		configureMySQLPool(db)
	}

	if conf.Server.DbAutoMigrate {
		if err := model.MakeMigrate(db); err != nil {
			fatal("数据库迁移失败", "err", err)
		}
		slog.Info("数据库自动迁移成功")
	}

	return db
}

// redactDSN 把 "user:pass@tcp(...)" 里的密码换成 ***; 没有密码段 (如 SQLite 路径) 原样返回。
// 密码里可能有 @ 或 :, 所以按最后一个 "@tcp(" / "@unix(" 之前、第一个 ":" 之后来切
func redactDSN(dsn string) string {
	at := strings.LastIndex(dsn, "@tcp(")
	if at < 0 {
		at = strings.LastIndex(dsn, "@unix(")
	}
	if at < 0 {
		return dsn
	}
	colon := strings.Index(dsn[:at], ":")
	if colon < 0 {
		return dsn
	}
	return dsn[:colon+1] + "***" + dsn[at:]
}

// MySQL 连接池: database/sql 默认不限最大连接、空闲连接永不过期。
// MySQL 会断开空闲超过 wait_timeout 的连接, 池里留着的死连接下一次拿出来用就是 "invalid connection";
// 突发流量时不限上限也可能把 MySQL 的 max_connections (默认 151) 打满
func configureMySQLPool(db *gorm.DB) {
	sqlDB, err := db.DB()
	if err != nil {
		slog.Warn("取底层连接池失败, 使用默认设置", "err", err)
		return
	}
	sqlDB.SetMaxOpenConns(50)
	sqlDB.SetMaxIdleConns(10)
	sqlDB.SetConnMaxLifetime(time.Hour)
	sqlDB.SetConnMaxIdleTime(10 * time.Minute)
}

// 根据配置文件初始化 Redis
func InitRedis(conf *g.Config) *redis.Client {
	rdb := redis.NewClient(&redis.Options{
		Addr:     conf.Redis.Addr,
		Password: conf.Redis.Password,
		DB:       conf.Redis.DB,
	})

	_, err := rdb.Ping(context.Background()).Result()
	if err != nil {
		fatal("Redis 连接失败", "err", err)
	}

	slog.Info("Redis 连接成功", "addr", conf.Redis.Addr, "db", conf.Redis.DB)
	return rdb
}

/*
启动阶段的致命错误

slog.SetDefault 会把标准库 log 的输出接到 slog 上, 并且当成 Info 级别,
配置里 Log.Level 是 error 时(部署用的 config.docker.yml 就是), log.Fatal
的内容会被直接丢掉, 容器只能看到一个 exit 1。这里统一用 Error 级别输出。
*/
func fatal(msg string, args ...any) {
	slog.Error(msg, args...)
	os.Exit(1)
}
