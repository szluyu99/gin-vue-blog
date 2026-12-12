最新版：有以下几个脚本
- `bootstrap.sh`：一键部署，MySQL 四容器，用 docker 里的 node 打包前端静态资源
- `bootstrap.sh lite`：一键部署，SQLite 三容器，不需要 MySQL
- `bootstrap.sh pull`：不本地构建，直接拉 GHCR 上 CI 构建好的镜像（可以叠加 `lite`）
- `bootstrap.sh caddy`：叠加 Caddy 自动 HTTPS（可以叠加 `lite` / `pull`）
- `bootstrap.sh dev`：一键部署，改用本机的 pnpm 打包前端静态资源（内部会调 `build_web.sh`）
- `build_web.sh`：用本机的 pnpm 打包两个前端项目，产物分别放到 `build/web/dist_blog` 和 `build/web/dist_admin`
- `clean_docker.sh`：手动清理本项目相关的旧 Docker 容器（含 Caddy 模式；`bootstrap.sh` 不再自动调用，`docker compose up` 会自己重建变化的服务）

一般来说，直接运行 `bootstrap.sh` 即可，打包最新代码并构建/启动容器。第一次会比较耗时，但后面有缓存会快很多：
- 只是想快速看效果、不想跑 MySQL：`./bootstrap.sh lite`
- 只想部署、不想在服务器上编译：`./bootstrap.sh pull` 或 `./bootstrap.sh lite pull`
- 想固定版本/回滚：在 `start/.env` 里把 `GVB_IMAGE_TAG` 改成 `v1.0.190` 或 `main-<sha>`

> `bootstrap.sh` 会自动判断本机是 `docker compose`（插件，新版）还是 `docker-compose`（独立命令，旧版），不用手动区分。

---

一键运行分成两步：
1. 环境准备: 需要 Docker 和 Docker Compose 环境
2. 开始运行: 执行 `bootstrap.sh` 脚本
3. 运行可能遇到的问题: 如果运行失败了，可以来这看看

# 1、环境准备

## Windows 环境 / Mac 环境

> 相信大部分小伙伴日常都是使用 Windows, 可以在 Windows 上使用 Docker 一键运行项目看效果。
> 
> 但是如果真的要部署到云服务器上，还是建议使用 Linux 哈。

安装 [Docker Desktop](https://www.docker.com/products/docker-desktop/) 即可，安装完自带 Docker 和 Docker Compose。

> 软件安装无脑下一步就行，遇到问题多百度。

## Linux 环境

> 如果是桌面版 Linux, 也可以直接安装 [Docker Desktop](https://www.docker.com/products/docker-desktop/) 即可

> 本文档编写的标准是基于 **Ubuntu 系统**，如使用其他 Linux 系统可能会有些许差异，遇到问题多百度。

#### 1. 安装必备依赖

```bash
sudo apt update && sudo apt install -y vim curl git
```

#### 2. 安装 Docker

> 以下内容摘自官方文档，且最新安装方法永远参考官方文档：[Install Docker Engine on Ubuntu](https://docs.docker.com/engine/install/ubuntu/)

1. 使用 `apt` 更新并安装依赖包

```bash
sudo apt-get update

sudo apt-get install \
    ca-certificates \
    curl \
    gnupg \
    lsb-release
```

2. 添加 Docker 官方 GPG 密钥

```bash
sudo mkdir -p /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
```

3. 设置仓库

```bash
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(lsb_release -cs) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
```

4. 安装 Docker Engine

```bash
sudo apt-get update

sudo apt-get install docker-ce docker-ce-cli containerd.io docker-compose-plugin
```

5. 验证是否安装成功

```
sudo docker run hello-world
```

#### 3. 确认 Docker Compose 可用

上一步的 `docker-compose-plugin` 已经带上了 Compose V2，验证一下：

```bash
docker compose version
```

> 如果用的是很旧的 Docker，只有独立命令 `docker-compose`，`bootstrap.sh` 也能正常工作，它会自动回退。

# 2、开始运行

## 不修改源码，直接快速运行

```bash
# 拉取项目
git clone https://github.com/szluyu99/gin-vue-blog
cd gin-vue-blog

cd deploy
./bootstrap.sh
```

如果只是查看运行效果，可以直接按照以上操作进行，采用默认环境变量即可。只是本地试用、不想多跑一个 MySQL 的话，可以用三容器模式：

```bash
./bootstrap.sh lite
```

服务器上不想编译前后端，可以拉 CI 构建好的镜像：

```bash
./bootstrap.sh pull        # MySQL 四容器
./bootstrap.sh lite pull   # SQLite 三容器
```

如果是线上部署，建议修改 start 中 .env 配置文件中的重要参数（数据库密码等）

> 后台的操作日志、登录日志、前端错误日志默认保留 180 天，每天清理一次更早的记录；想改就在 `.env` 里设 `LOG_RETENTION_DAYS`，`0` 表示永久保留。

> 建议在 `.env` 里设置 `SITE_URL=https://你的域名`：`/sitemap.xml`、`/rss.xml` 和邮件里的链接都用这个地址。不设置时 sitemap / RSS 按请求的 `X-Forwarded-Proto` + `Host` 推断；邮件里的链接不能这样做（Host 可被伪造），所以找回密码、邮箱验证和评论提醒都会跳过发信，找回密码接口会提示站点未配置访问地址。

### 后台独立域名（可选）

默认情况下后台在 `主域名/admin/` 下。想把后台放到单独的子域名（如 `admin.example.com`），在 `.env` 里设置：

```bash
ADMIN_SERVER_NAME=admin.example.com
```

这个域名只会提供后台页面和 `/api`，其余路径返回 404，后台的 CSP 也比前台更严（不放开 MathJax、hitokoto）。不配置或不把 DNS 指过来时，后台照旧用主域名的 `/admin`，不需要额外操作。

注意：手动放证书时，证书要同时包含主域名和后台域名；用下面的 Caddy 模式则两个域名的证书都会自动申请。前后台共用同一个 `gvb_token` cookie 名，两个域名互不相干，各自登录。

### 找回密码 / 邮件服务（可选）

前台登录框里的「忘记密码」需要 SMTP。在 `.env` 里填：

```bash
EMAIL_HOST=smtp.qq.com
EMAIL_PORT=465
EMAIL_FROM=你的邮箱
EMAIL_SMTP_USER=你的邮箱
EMAIL_SMTP_PASS=SMTP 授权码   # 不是邮箱登录密码
```

连接邮件服务器时会校验 TLS 证书。自建邮件服务器用自签证书时，设置 `EMAIL_INSECURE_SKIP_VERIFY=true` 跳过校验；公共邮箱（QQ、163、Gmail 等）不要打开。

填完重启 `gvb-server` 生效。重置链接只用 `SITE_URL`（或 `ALLOWED_ORIGINS` 白名单里的第一个地址），不会用请求的 Host —— 否则伪造 Host 就能把一次性 code 引到攻击者的服务器。没配邮件服务时接口提示「站点未配置邮件服务」（6105），没配可信站点地址时提示「站点未配置访问地址」（6107），都不会假装发送成功。

同一套 SMTP 也用于评论邮件提醒：后台「网站管理 → 评论邮件提醒」打开后，文章被评论、评论被回复会给接收者发邮件。默认关闭，没配 SMTP 时即使打开也不会发送。

### 桌宠 Live2D 形象（可选）

桌宠自带两个自绘形象（看板娘、小猫），不需要任何配置。想换成 Live2D 模型时：

1. 到 Live2D 官网下载 Cubism SDK for Web，阅读并同意其授权协议，取出 `Core/live2dcubismcore.min.js`。Cubism Core 是专有软件，项目不随仓库分发
2. 准备一个你有使用授权的 Cubism 4 / 5 模型（`.model3.json` 和它引用的 moc3、贴图、动作）。官方示例模型（如 Hiyori）遵循 Live2D 的免费素材授权，个人和小规模使用可用，商用前请确认条款
3. 放进数据目录，结构如下（`${DATA_DIRECTORY}` 默认 `./gvb`）：

```
${DATA_DIRECTORY}/file/live2d/
├── live2dcubismcore.min.js      # 文件名和位置固定
└── hiyori/
    ├── Hiyori.model3.json
    ├── Hiyori.moc3
    └── ...
```

4. `docker compose up -d` 让 `gvb-web` 带上这个挂载（目录是只读挂载，之后增删模型不用重启）
5. 后台「网站管理 → 桌宠」：形象选「Live2D」，模型地址填 `/live2d/hiyori/Hiyori.model3.json`

模型的 `TapBody` 动作组会在点赞、读完文章时播放，`Idle` 用于平时；视线会跟着鼠标。素材在同源下加载，不用改 CSP。没放好文件或地址写错时，前台会退回自绘看板娘，浏览器控制台里有 `[desk-pet]` 开头的原因。渲染库（约 90KB gzip）只在选了 Live2D 且桌宠没被收起时才下载。

本地开发时把同样的文件放到 `gin-blog-front/public/live2d/`（已在 .gitignore 里）。

桌宠的其他配置（大小、默认位置、手机端表现、自定义台词、偶尔说一言、是否允许访客换装）都在后台「网站管理 → 桌宠」标签页里，不需要改配置文件。

## 部署模式

| 模式 | 容器 | 数据库 | 命令 |
| --- | --- | --- | --- |
| 默认 | gvb-web / gvb-server / gvb-redis / gvb-mysql | MySQL | `./bootstrap.sh` |
| 三容器 | gvb-web / gvb-server / gvb-redis | SQLite | `./bootstrap.sh lite` |
| 拉镜像 | 同上，镜像来自 GHCR | MySQL 或 SQLite | 追加 `pull` |
| 本机打包 | 同默认，前端用本机 pnpm | MySQL | `./bootstrap.sh dev` |
| 自动 HTTPS | 在上面基础上加 Caddy | 任意 | 追加 `caddy` |

compose 里同时写了 `image:` 和 `build:`：`pull` 模式直接拉 `ghcr.io/szluyu99/gvb-web` 与 `gvb-server`，源码模式用 `--build` 本地构建并打成同名镜像。`GVB_IMAGE_TAG` 默认 `latest`，也可以固定到 `v1.0.190` 或 `main-<sha>` 回滚。镜像同时提供 `linux/amd64` 和 `linux/arm64`，ARM 服务器 / 树莓派不用本地编译。

### Caddy 自动 HTTPS（可选）

不想手动放证书，可以叠加 Caddy：

```bash
./bootstrap.sh caddy        # MySQL + Caddy
./bootstrap.sh lite caddy   # SQLite + Caddy
```

前提是 `SERVER_NAME` 已经解析到这台机器、80/443 可公网访问，Caddy 会自动申请并续期证书。它占 80/443，nginx 退到 `127.0.0.1:8080/8443` 只做静态文件和 `/api` 反代。

本地/内网测试把 `start/.env` 里的 `CADDYFILE` 改成 `Caddyfile.internal`，Caddy 会用自签的内部 CA，浏览器会提示证书不受信任，属正常。

配置了 `ADMIN_SERVER_NAME` 时，`bootstrap.sh` 会把它拼进一份 `start/Caddyfile.generated` 并挂给 Caddy，后台域名同样自动签证书；不配则挂原来的 `Caddyfile`。两个域名都要提前把 DNS 指到这台机器。

> 本仓库发布的 `gvb-web` / `gvb-server` 已设为 public，`./bootstrap.sh pull` 直接拉取即可，不需要 `docker login`（2026-12-06 用空 docker 配置匿名验证过）。如果你 fork 后自己发布，package 默认是 private，第一次 pull 前要先 `docker login ghcr.io`（用户名填 GitHub 用户名，密码用 Personal Access Token），或在 GitHub 网页把 package 设为 public。

服务之间按服务名互连（`gvb-server`、`gvb-redis`、`gvb-mysql`），不再固定 `172.12.0.0/24` 网段和每个容器的 IP。数据分别在：

- SQLite：`start/gvb/data/sqlite/gvb.db`
- MySQL：`start/gvb/data/mysql`
- Redis：`start/gvb/data/redis`
- 上传文件：`start/gvb/file/uploaded`

## 备份与恢复

```bash
cd deploy
./backup.sh                 # 输出到 deploy/backups/gvb-backup-<时间>.tar.gz
./backup.sh /data/backups   # 指定目录

./restore.sh backups/gvb-backup-20261205-120000.tar.gz
./restore.sh <archive> -y   # 跳过确认, CI / 脚本里用
```

备份里同时包含数据库和 `file/uploaded` 上传文件。MySQL 用 `mysqldump`，SQLite 有 `sqlite3` 时用 `.backup`，没有就复制 db + WAL（建议低峰期跑）。备份完成后会在旁边写一个 `.sha256`，`restore.sh` 解压前先校验，传输中断或磁盘损坏的包会直接拦下。恢复会先停 `gvb-server`，替换数据后启动整站；旧的 `uploaded` 目录会改名成 `uploaded.bak-<时间>` 留档，默认只留最近 3 份（`UPLOADED_KEEP_BACKUPS` 可调，0 关闭清理）。

恢复前会先用 `backup.sh` 把当前数据再备份到 `deploy/backups/pre-restore/`，拿错备份文件时还能退回来；全新空库恢复时这步会失败，只告警，不影响恢复。`deploy/backups/` 已在 `.gitignore` 里，不要提交。

`backup.sh` 默认只保留最近 10 份（`KEEP_BACKUPS=10`），适合直接放 cron；`KEEP_BACKUPS=0` 关闭清理。`pre-restore/` 下的恢复前快照默认只留最近 3 份（`PRE_RESTORE_KEEP_BACKUPS` 可调，0 关闭清理）。

> 恢复是覆盖操作，先确认备份文件对应的是 MySQL 还是 SQLite 模式（`backup.info` 里有 `mode`），不要拿 MySQL 备份往三容器 SQLite 栈上恢复。

## 监控指标（可选）

默认不开放指标端点。在 `config.yml`（或 `config.docker.yml`）的 `Server` 下写一个随机 token：

```yaml
Server:
  metrics-token: "换成你自己的随机串"
```

之后 `GET /api/metrics` 会以 Prometheus 文本格式返回进程、数据库连通性、已公开文章数、待发布定时文章数、评论 / 用户数、内存与 goroutine 等指标，请求需带 `Authorization: Bearer <token>`：

```bash
curl -H "Authorization: Bearer <token>" http://127.0.0.1:8765/api/metrics
```

Prometheus 的抓取配置示例：

```yaml
scrape_configs:
  - job_name: gin-vue-blog
    metrics_path: /api/metrics
    authorization:
      credentials: <token>
    static_configs:
      - targets: ["blog.example.com"]
```

`metrics-token` 留空时端点返回 404，不会暴露它的存在；数据库不通时 `gvb_db_up` 为 0，端点本身仍可抓取，便于区分「进程挂了」和「数据库挂了」。

配置 token 后还会顺带记录 HTTP 请求指标，不配置时不挂中间件、日常请求没有额外开销：

- `gvb_http_requests_total{method,route,status}`：按请求数。`route` 是注册的路由模板（如 `/api/article/:id`）而不是真实 URL，否则每个 id 都会生成一条新序列；没匹配到路由的一律记为 `unmatched`，抓取 `/api/metrics` 本身不计入
- `gvb_http_request_duration_seconds`：请求耗时直方图，可配合 `histogram_quantile(0.95, ...)` 看 p95
- `gvb_scheduled_job_last_run_timestamp_seconds`：定时发布任务最近一次成功执行的时间（30 秒一轮）；`time()` 减去它持续变大说明任务停了或一直失败，即使当前没有到点的文章也能发现
- `gvb_scheduled_published_total`：定时发布任务累计转公开的文章数

`deploy/monitoring/alerts.yml` 提供了一组告警规则示例（后端不可达、数据库不可用、定时文章过点未发布、定时任务停摆、5xx 比例过高、p95 偏慢、堆内存偏高），在 Prometheus 的 `rule_files` 里引用即可；`gvb_scheduled_overdue` 正常应恒为 0，持续大于 0 说明定时发布任务没在跑。

告警的去重、分组和通知交给 Alertmanager：`deploy/monitoring/alertmanager.yml` 是一份带 webhook / 邮件占位符的示例，把地址换成自己的即可；`GvbDown` 触发时会抑制同一实例上的派生告警，避免刷一屏。

### 一条命令起整套监控（可选）

`deploy/monitoring/docker-compose.yml` 会把 Prometheus、Alertmanager、Grafana 一起拉起来，面板自动导入，端口只绑本机：

```bash
cd deploy/monitoring
cp prometheus.example.yml prometheus.yml   # 填 metrics-token 与站点地址
vi alertmanager.yml                        # 把 webhook / 邮件占位符换成自己的
GRAFANA_PASSWORD='换成强密码' docker compose up -d
```

起来之后：

- Prometheus：`http://127.0.0.1:9090`（抓取目标与告警规则都能在这里看到）
- Alertmanager：`http://127.0.0.1:9093`
- Grafana：`http://127.0.0.1:3000`，`admin` / `GRAFANA_PASSWORD`；「gin-vue-blog」文件夹里已有概览面板

`prometheus.yml` 里有 token，已加进 `.gitignore`，不要提交。要在远程看面板，别直接改端口绑定，在前面加一层反向代理与鉴权更稳妥。

`deploy/monitoring/dashboard.json` 是可以直接导入 Grafana 的概览面板（Dashboards → New → Import → 上传文件），包含后端 / 数据库存活、5xx 比例、p95 延迟与最慢路由、定时发布状态、请求速率、内存与 goroutine。导入后先选 Prometheus 数据源，`Job` 变量默认 `gin-vue-blog`。

## 修改源码后，进行运行

修改 gin-blog-server 后端源码，不需要额外做什么，因为后端构建镜像时直接依赖 gin-blog-server 中的 Dockerfile

前端源码同理，直接重新执行 `bootstrap.sh` 就会用容器里的 node 重新打包。

如果想用本机的 pnpm 打包（更快，但需要本机有 node），执行 `bootstrap.sh dev`，它会调 `build_web.sh`
把 gin-blog-front 的产物放到 `build/web/dist_blog`、gin-blog-admin 的产物放到 `build/web/dist_admin`。

只想重启容器不重新打包，可以直接再跑一次 `bootstrap.sh`（会走缓存），或者进 start 目录：

```bash
# 默认是 SQLite 三容器
docker compose up -d

# MySQL 四容器
docker compose -f docker-compose.yml -f docker-compose.mysql.yml up -d
```

> 前提是 `start/.env.secrets` 已经存在（第一次跑 `bootstrap.sh` 时生成），否则 compose 会报错。

> 重启是安全的：后端收到 `SIGTERM` 会先把 Redis 里的点赞数 / 浏览数 / 访问量落库再退出，
> 启动时又会把 Redis 里缺的键从 `counter_snapshot` 表补回去。所以 `docker compose restart`
> 或重建容器都不会把这些计数清零，详见 `gin-blog-server/README.md` 的「需要注意的缓存」。

## 线上部署的注意事项

线上部署，其实就是在服务器上运行起这个项目，有两个地方的参数推荐调整一下。

> 如果你不在乎安全性，可以忽略这些建议，直接部署项目。

1、数据库密码不再写死在仓库里

`bootstrap.sh` 第一次运行会从 `start/.env.example` 生成 `start/.env`，并把
`REDIS_PASSWORD`、`MYSQL_ROOT_PASSWORD` 换成随机值（`.env` 已加入 `.gitignore`，
不要提交）。想自己指定密码，在生成 `.env` 之后再改这两个值。

其他根据需求修改，一般不用动

> MySQL / Redis 的端口只绑定在 `127.0.0.1`，不暴露到公网；本机客户端连
> `127.0.0.1:${MYSQL_PORT}` 即可。
>
> JWT 密钥、session 盐和管理员初始密码不在 `.env` 里：`bootstrap.sh` 第一次运行会生成
> `start/.env.secrets`（已在 `.gitignore` 中），compose 通过 `env_file` 注入给后端。
> `config.docker.yml` 是 release 模式，后端启动时会拒绝空值和仓库里的示例密钥，
> 所以第一次部署必须走 `bootstrap.sh`，直接在 `start` 目录 `docker compose up`
> 会因为缺 `.env.secrets` 报错。换掉 JWT / session 会让所有已签发的 token 和 session 立即失效。

2、后端镜像的构建直接依赖于 gin-blog-server 中的源码，构建时加载的是 gin-blog-server/config.docker.yml 配置文件。

其中有一些参数推荐重新设置，具体可以查看该文件注释。

---

管理员账号是 admin，初始密码在 `start/.env.secrets` 的 `INITIAL_ADMIN_PASSWORD` 里。
<font color=red>首次启动会把数据库里的默认密码自动换成这个值；登录后请立即修改。</font>

> release 模式下不会创建 `guest` 这个只读演示账号；示例数据里仍然是默认密码的账号
> （guest / superadmin / 演示的 test、user）会在启动时被自动禁用，superadmin 的超级管理员标记一并清掉。

# 3、运行可能遇到的问题

## gvb-mysql 和 gvb-server 无法启动

gvb-mysql 服务 和 gvb-server 服务运行不起来，很有可能是因为你本机已经有了一个 MySQL 服务占用了 3306 端口，所以 gvb-mysql 运行失败，然后由于 gvb-server 依赖 gvb-mysql，所以它也运行失败。
- 解决方案一：关闭本机的 MySQL 服务，自行百度
- 解决方案二：修改 .env 文件中的 `MYSQL_PORT` 为其他端口
- 解决方案三：不用 MySQL，改用三容器模式：`./bootstrap.sh lite`（数据库走 SQLite）

> 解决方案二中修改了 MySQL 的端口是 Docker 容器对外暴露的端口，即我如果修改为 33069，则我本机通过 Navicat 连接的应该是 127.0.0.1:33069 的 mysql 服务。但是 MySQL 容器内是固定运行在 3306 端口的。但是容器和主机，以及容器之前是互相隔离的，所以不会有影响。


## gvb-web 和 gvb-server 无法启动

gvb-web 的日志中报错如下：

```
'：No such file or directory
```

如果是 Windows 系统，clone 前先执行下面这条指令，或者直接下载 ZIP 而不是通过 git clone 克隆项目。Linux 和 Mac 不需要。

```bash
# 防止 git 自动将换行符转换为 crlf
git config --global core.autocrlf false
```

> 原因是该项目开发时基于 Linux，本项目规范使用 lf 换行符。而 Windows 的 git 在自动拉取项目时会将项目文件中换行符转换为 crlf，经过测试，构建过程会产生 BUG。

## 如果已经运行过，又修改了 .env 中的数据库密码重新运行

需要把原来的数据文件删除：MySQL 是 `start/gvb/data/mysql`，SQLite 是 `start/gvb/data/sqlite`（注意先备份）。