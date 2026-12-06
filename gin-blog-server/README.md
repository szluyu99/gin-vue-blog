# gin-blog-server

博客后端。Go 1.26 + Gin + GORM，支持 SQLite / MySQL，**Redis 为必需依赖**（默认 `127.0.0.1:6379` 的 DB 7）。

监听 `:8765`，接口前缀 `/api`。

## 启动

配置文件是 `config.yml`（程序从 `cmd` 目录下以 `../config.yml` 读取）。默认为 SQLite，开箱即用：

```bash
go mod tidy
cd cmd
go run main.go
```

`DbAutoMigrate: true` 时启动会自动迁移表结构，但**只建表、不造数据**。

## 初始化数据

### SQLite

第一次启动后需要手动生成基础数据（菜单、资源、角色、默认用户、网站配置、页面封面）：

```bash
cd cmd
sh generate_data.sh          # 内部执行 go run main.go -t "all"
```

生成默认角色 `admin`、`guest` 和同名用户，密码都是 `123456`。后台登录用 `admin / 123456`。

如需一个拥有全部权限的超级管理员（`superadmin / superadmin`）：

```bash
sh create_superadmin.sh
```

> `generate_data.sh` 只生成系统基础数据，**不含文章、分类、标签、评论、友链等内容数据**，这些需要自己在后台添加。
> `assets/gvb.sql` 里有一份示例内容数据，但它是 MySQL 格式（Navicat 导出），SQLite 下需要先转换才能导入。

### MySQL

`config.yml` 中改 `DbType: "mysql"` 并填好连接信息，然后导入 `assets/gvb.sql`（已包含表结构和示例数据）。

## 站点级输出

`/sitemap.xml`、`/rss.xml`、`/robots.txt` 由后端按数据库里的公开内容直接生成（不是 SPA 页面），
部署时由 nginx / Caddy 转发。`SITE_URL` 可以指定站点域名，不设置时按请求的
`X-Forwarded-Proto` + `Host` 推断。sitemap 收录静态页、有公开文章的分类 / 标签页、公开文章与说说；
RSS 输出最近 20 篇全文（`content:encoded`）并带分类，阅读器可识别订阅源地址。

## 需要注意的缓存

`page`（页面封面）和 `config`（博客配置，含「关于我」）在 Redis 里是 10 分钟的读穿缓存。走后台接口改动会立即失效；直接改库或跑 `generate-data` 灌种子不会触发失效，等 TTL 到期即可，急的话手动删：

```bash
redis-cli -n 7 del page config
```

点赞数 / 浏览数 / 访客地域 / 按天访问量**故意不设过期时间**（按天的那个例外，30 天）：这些计数只在 Redis 里累加，数据库没有对应字段，Redis 就是唯一数据源，过期等于丢数据。

不过它们有落库备份：后端每 10 分钟、以及收到 `SIGTERM` / `SIGINT` 时把计数抄一份进 `counter_snapshot` 表，启动时把 Redis 里缺的键补回去（`internal/counter.go`）。回填只补不存在的键，不会用旧备份覆盖 Redis 里的活数据。按天的访问量不在备份范围内——它只是趋势图的原料。



## 前端不想启动后端？

博客前台和后台都内置了 Mock 模式，把对应目录 `.env.development` 中的 `VITE_USE_MOCK` 设为 `true` 即可完全脱离后端运行，详见各自的 README。

## 测试

```bash
go test ./...              # 8 个包: model / handle / middleware / global / utils / 路由注册

go test ./... -cover       # 看覆盖率
```

测试用 SQLite 内存库和 [miniredis](https://github.com/alicebob/miniredis)，不需要真实的 MySQL / Redis。

## 其他

```bash
./swag_init.sh    # swag init 生成 Swagger 文档到 docs/
```

`docs/` 是生成产物但需要一起提交，CI 会校验它和代码里的注解是否一致。没有 `swag` 命令时先
`go install github.com/swaggo/swag/cmd/swag@v1.16.6`。

> 注意：给 model 结构体的字段加注释会被 swag 当成该字段的 description 写进文档，容易覆盖掉原有说明。

`cmd/run_swag.sh` 是生成文档后顺便启动服务的便捷脚本，只想生成文档用上面的 `swag_init.sh`。

目录约定：`internal/model` 返回 error，`internal/handle` 负责错误码与响应；JSON 字段统一 **小写 + 下划线**，Go 结构体用驼峰。

