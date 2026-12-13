<p align="center">
<a href="https://szluyu99.github.io/gin-vue-blog/">
<img src="./images/头像.jpeg" width="140" height="140" alt="gin-vue-blog" style="border-radius: 50%">
</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Go-1.26-blue"/>
  <img src="https://img.shields.io/badge/Gin-v1.12-blue"/>
  <img src="https://img.shields.io/badge/GORM-v1.31-blue"/>
  <img src="https://img.shields.io/badge/Vue-v3.5-green"/>
  <img src="https://img.shields.io/badge/Vite-v8-green"/>
  <img src="https://img.shields.io/badge/UnoCSS-v66-green"/>
</p>

一个前后端分离的博客项目：Go + Gin 后端，Vue 3 前台 + Vue 3 后台。

- Github: [szluyu99/gin-vue-blog](https://github.com/szluyu99/gin-vue-blog)
- Gitee: [szluyu99/gin-vue-blog](https://gitee.com/szluyu99/gin-vue-blog)
- 交流 QQ 群: 777260310

欢迎 Star 和 PR。

## 特点

同类学习项目常见的功能这里都有（见下面的「功能」），下面几条是不太常见的：

- **有测试**：后端 11 个包，前台 137 个文件 1558 条、后台 555 条组件与工具测试。回归测试都验证过「把修复回退后会变红」，而不是只验证当前实现
- **CI 不止跑测试**：还会起完整的 Docker Compose 栈，校验权限种子数据的不变式（admin 能改配置、新注册用户不能读写后台、未登录被拦、重复灌种子不新增资源），用 Lighthouse 守住前台性能预算，并把镜像发布到 GHCR
- **不启动后端也能跑**：两个前端内置 mock 模式，GitHub Pages 上有在线演示；前台还能导出成纯静态站（`pnpm build:static`），内容、搜索、RSS 全在构建期生成，稍后读 / 阅读进度 / 主题 / 朗读等本地功能照常。也可以直接写 Markdown：`content/` 目录放文章和配置，`pnpm build:static:content` 生成整站，不需要后端和数据库（格式见 [content/README.md](./content/README.md)）
- **决策有记录**：[code_audit.md](./code_audit.md) 逐条记录审查出的问题、成因与修法，[roadmap.md](./roadmap.md) 记录做了什么、以及为什么不做某些事

## 在线预览

纯前端 Mock 数据，不依赖后端，由 GitHub Actions 自动部署：

- 博客前台: <https://szluyu99.github.io/gin-vue-blog/>
- 博客后台: <https://szluyu99.github.io/gin-vue-blog/admin/> （任意账号密码均可登录）
- 静态站预览: <https://szluyu99.github.io/gin-vue-blog/static/> （内容由构建期导出的 JSON 提供，不假装有后端：评论 / 点赞 / 登录入口都会隐藏）
- 接口文档: <https://szluyu99.github.io/gin-vue-blog/api-docs/> （Swagger 注解生成，静态托管无法在线调用）

> 演示数据来自前端内置假数据（`src/mock`），改动仅存在于当前页面，刷新即还原。

![前台首页](./images/前台首页.png)

![前台文章列表](./images/前台文章列表.png)

![后台文章列表](./images/后台文章列表.png)

## 功能

前台（`gin-blog-front`）：

- 界面参考 Hexo 主题 Butterfly，响应式适配移动端
- 暗色模式：首次访问跟随系统偏好，可手动切换并记住选择，刷新无闪屏
- 文章详情支持目录锚点、推荐文章；侧栏「热门文章」按阅读量排行（前三名标色，显示阅读数）
- 说说：轻量短内容，支持置顶、公开/私密和评论，首页头部轮播展示最新说说
- 朗读：文章分享按钮里用浏览器自带的语音合成念正文，按句分段、跳过代码块与表格，随时可停，语速可在主题面板调慢 / 正常 / 快；不支持语音合成的浏览器不显示入口
- 阅读体验：顶部阅读进度条、代码块一键复制、超过 90 天的文章提示内容可能过时；系统开启「减少动态效果」时关闭入场动画与平滑滚动；正文可在默认字体和宋体之间切换；本地上传的封面按卡片宽度取缩略图，不下载原图
- 文章列表分页（分类 / 标签下同样分页）；首页文章流滚动加载, 提前预取下一页
- 归档按年月分组的时间轴，月份可以点标题收起；标签云字号按文章数映射
- 评论 + 回复，留言弹幕墙（弹幕速度可调）；评论和留言都能插入常用表情，带轻量反垃圾（链接数限制、短时间重复内容拒绝）
- 站内通知：评论被回复 / 自己的文章被评论时头部铃铛提醒，有独立通知页，列表按天分组；点通知直接跳到文章里那条评论并高亮。可选的邮件提醒会在评论公开后发到接收者邮箱（后台开关，需先配置 SMTP）
- 点赞、收藏与访客统计：文章可收藏（稍后读），个人中心「我的收藏」按收藏时间列出、支持加载更多；详情页显示被收藏次数
- 回访体验：文章页记住上次读到的位置，下次进来提示「继续阅读」，首页有带进度条的续读卡片；首页、列表和搜索结果标出「读到 42%」；最近阅读可暂停记录、清理 30 天前的旧记录，「已读」标记可在主题面板整体关掉；搜索弹窗记住最近 8 个关键词，可一键清空，搜索页按 Esc 清空输入
- 用户注册：默认直接建号，可开启邮箱验证码注册（`config.yml` 的 `Captcha.SendEmail`）
- 主题：7 套风格（晴空 / 极光 / 樱花 / 森林 / 纸墨 / 印刷 / 琥珀）× 浅色 / 深色 / 跟随系统，顶栏或右下角调色板打开主题面板实时切换；颜色、圆角、阴影、毛玻璃全部走 CSS 变量（`gin-blog-front/src/styles/themes.css`），新增风格只要补一组变量
- 分享与 SEO：文章页按数据写 description / og 标签和 `BlogPosting` + `BreadcrumbList` JSON-LD；`sitemap.xml` / `rss.xml` / `robots.txt` 由后端按数据库生成（站点地图收录有公开文章的分类页、标签页），页脚有 RSS 订阅入口；搜索引擎爬虫访问文章详情 / 分类 / 标签页由 Nginx 按 UA 转发到后端生成的 HTML 快照（分类、标签页列出公开文章入口），普通浏览器仍加载 SPA

后台（`gin-blog-admin`）：

- 界面：5 种主色（青黛 / 晴空 / 极光 / 樱花 / 森林）× 浅色 / 深色 / 跟随系统，顶栏调色板切换并记住；登录页、仪表盘、顶栏与标签栏重新设计，窄屏侧栏自动收成图标栏
- JWT 鉴权 + 基于角色的权限控制，菜单和接口权限均可在后台动态配置
- 首页仪表盘：待审核评论 / 留言、最新文章、分类分布、访客地域、最近登录、近 14 天访问趋势
- 前端菜单由后端下发（动态路由）
- Markdown 文章编辑，支持 `.md` / `.markdown` 和 WordPress 导出文件（WXR `.xml`）导入；批量导出为 zip（每篇一个 `.md`，标题做文件名）；每次保存留最近 10 个历史版本，可预览并回滚
- 操作日志、登录日志（含失败记录）、在线用户监听与强制下线
- 前端错误日志：前后台的未捕获异常自动上报到后台列表，同类错误按指纹聚合只累加次数（不引 Sentry）
- 用户与角色可禁用：禁用后登录被拒、已签发的 token 立即失效
- 文件上传支持本地和七牛云；上传记录进「媒体库」，可搜索、复制地址、删除（历史文件不回溯收录）
- CRUD 操作封装为通用 Hook

## 技术栈

后端：Go / Gin / GORM / SQLite（默认，可换 MySQL）/ Redis / Viper / `log/slog`

前端：Vue 3 / Vite / Vue Router / Pinia / UnoCSS / VueUse / Axios，后台额外使用 Naive UI，包管理用 pnpm

其他：Docker Compose 一键部署、Nginx 静态资源与反向代理、七牛云对象存储、腾讯云人机验证（可选，默认关闭）

## 目录结构

```bash
gin-vue-blog
├── gin-blog-admin      # 博客后台前端
├── gin-blog-front      # 博客前台前端
├── gin-blog-server     # 博客后端
└── deploy              # Docker 部署
```

后端：

```bash
gin-blog-server
├── cmd                 # 程序入口, 数据初始化脚本
├── internal            # handle 接口 / model 数据 / middleware 中间件 / global 配置与错误码 / utils
├── docs                # Swagger 文档
├── assets              # 资源文件
├── config.yml          # 配置文件
└── Dockerfile
```

前端两个项目结构一致（`src` 下 api / components / mock / router / store / utils / views，后台额外有 `layout`、`composables`），细节见各自 README。

## 快速开始

**本地开发见 [quick_start.md](./quick_start.md)**，含 Mock 模式（不启动后端）和完整启动两种方式、访问地址、默认账号和常见问题。

初始化数据只含系统基础数据（菜单 / 接口 / 角色 / 配置），不含文章。要一批能点得动的内容（分类、标签、15 篇文章、评论与回复、留言、友链）用 `./dev.sh fresh --demo`，或 `cd gin-blog-server/cmd/generate-data && go run main.go -t demo`。

只想看效果，用 Docker Compose 一键运行（需要 Docker + Docker Compose，Windows 请用 GitBash）：

```bash
git clone https://github.com/szluyu99/gin-vue-blog
cd gin-vue-blog/deploy
./bootstrap.sh
```

前台 [localhost](http://localhost/)，后台 [localhost/admin](http://localhost/admin)。管理员初始密码由 `bootstrap.sh` 生成，在 `deploy/start/.env.secrets` 的 `INITIAL_ADMIN_PASSWORD` 里（首次启动时自动写入数据库，登录后请立即修改）。

不想多跑一个 MySQL 可以用三容器模式（SQLite）：`./bootstrap.sh lite`。服务器上不想编译前后端，直接拉 CI 构建好的镜像：`./bootstrap.sh pull`（MySQL）或 `./bootstrap.sh lite pull`（SQLite）；镜像 `ghcr.io/szluyu99/gvb-web`、`ghcr.io/szluyu99/gvb-server` 是 public 的，不用登录即可拉取，同时提供 `linux/amd64` 与 `linux/arm64`，每次 main 冒烟通过后更新，也可以用 `v1.0.138` 这类版本 tag 固定。不想手动放证书可以叠加 Caddy 自动 HTTPS：`./bootstrap.sh caddy`（可和 `lite` / `pull` 组合）。

详细部署文档见 [deploy/README.md](./deploy/README.md)。

> Windows 下 clone 前建议执行 `git config --global core.autocrlf false`，本项目使用 lf 换行符，crlf 会导致 Docker 构建异常。
>
> Docker 部署若开启了邮箱验证注册（`Captcha.SendEmail: true`），需要把 `SITE_URL` 设为站点域名：验证邮件里的链接只用 `SITE_URL`（或 `ALLOWED_ORIGINS` 白名单）拼接，不会用请求 Host。没配置时接口返回 6107，不发送邮件。

## 测试与 CI

```bash
cd gin-blog-server && go test ./...   # 后端: model / handle / middleware / global / utils / 路由注册, 11 个包
cd gin-blog-front  && pnpm test       # 前台: vitest, 137 个文件 1558 条
cd gin-blog-admin  && pnpm test       # 后台: vitest, 57 个文件 555 条
```

浏览器冒烟测试在 [e2e/](./e2e)，分两组：动态站 14 条，需要先起整站（`./dev.sh` 或 `deploy/bootstrap.sh`），覆盖首页 → 文章详情、文章 JSON-LD、爬虫 HTML 快照、前台登录 cookie、点赞只接受 POST、后台批量导出、后台登录、移动端顶栏与目录抽屉、前后台主题切换与刷新保持、安全响应头、sitemap / RSS / robots；静态站 8 条（`npm run test:static`），CI 自己构建并起静态服务器，覆盖首页卡片、直达 / 刷新详情、交互入口隐藏、归档 / 分类 / 标签 / 专栏 / 说说、浏览器内搜索、留言板只读、RSS / 站点地图、每篇文章的直达地址。

前端测试以回归为主：每条都验证过「把修复回退后会变红」，覆盖的具体缺陷见 [code_audit.md](./code_audit.md) 的「组件测试」一节。

`.github/workflows/ci.yml` 在 push 和 PR 时跑四组任务：**Server**（`gofmt` / `go vet` / `go test`，并校验 `docs/` 与 Swagger 注解一致）、**Frontend**（两个前端各跑 lint / test / build）、**Docker**（用 Frontend 的产物构建两个镜像并启动做健康检查，main 有新提交时冒烟通过后推到 GHCR）、**Deploy**（起完整 compose 栈，校验权限种子数据的不变式，再用 Playwright 跑真实浏览器冒烟）。

## 后续计划

计划、取舍与「为什么不做某些事」都在 [roadmap.md](./roadmap.md)，接手先看那里的「当前状态」一节。
版本记录见 [CHANGELOG.md](./CHANGELOG.md)。

明确不做的：ElasticSearch 搜索、整页 SSR / SSG（纯静态部署改走构建期导出 JSON，见 roadmap 的「静态站」一节）、第三方登录、国际化、后端日志切割、把后台的 `@iconify/vue` 换成 UnoCSS 图标类 —— 每条的理由见 roadmap。
