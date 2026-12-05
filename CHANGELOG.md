# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。
版本号在第一个正式发布（`v1.0.0`）后按语义化版本维护。

## [1.0.0] - 2026-12-05

第一个正式版本，汇总 2026-12 这一轮完整的体检、安全加固与工程化改造。
逐条的问题定位和取舍见 [code_audit.md](./code_audit.md) 与 [roadmap.md](./roadmap.md)。

### 安全

- 注册用户改用独立的 `user` 角色，不再继承 guest 的后台只读权限；旧数据启动时自动迁移
- 空库随机生成初始管理员密码；release 启动时重置或禁用示例账号；MySQL 示例数据移除可用的 superadmin
- JWT 带 `token_version`，改密/退出后旧 token 立即失效；写接口按 IP 限流
- 文章、评论、留言富文本统一走 DOMPurify 消毒；用户网站只允许 http(s)
- 点赞用集合语义去重，修复并发下计数漂移；文章 ID 空间与 `article.user_id` 对齐
- nginx 启用严格 `script-src 'self'` 的 CSP（主题脚本外置），补齐基础安全响应头
- 登录态只放 HttpOnly + SameSite=Lax cookie，前端不再把 token 写进 localStorage；
  后台「记住我」只保存用户名，不留明文密码；升级启动时会清掉旧版本残留的 token 与密码
- 点赞与退出登录从 GET 改为 POST，状态变更不再能被跨站链接/图片顺带触发
- 数据库端口只绑本机，部署密码随机生成且不进仓库；后端端口也只绑本机，
  公网请求统一走 nginx，接口文档只能从本机或 SSH 隧道访问

### 新增

- 站点级输出：`/sitemap.xml`、`/rss.xml`、`/robots.txt`，`SITE_URL` 可指定域名；
  RSS 在 `content:encoded` 里输出文章全文，正文中的站内图片/链接自动补全成站点绝对地址
- 部署可选「后台独立域名」：设置 `ADMIN_SERVER_NAME` 后该域名只提供后台页面与 `/api`，
  其余路径 404，后台 CSP 更严；不配置时后台仍走主域名 `/admin`
- 找回密码：前台登录框「忘记密码」发一次性邮件链接（15 分钟内有效、只能用一次），
  重置成功后撤销该用户全部已登录 token；接口不会暴露邮箱是否注册过
- 评论框可以插入常用表情；评论列表给博主的评论与回复打「博主」标记；
  站内通知支持逐条删除；文章版权区可一键复制链接
- 个人中心可以修改密码（需要旧密码，成功后所有设备都要用新密码重新登录）
- 后台写作页「保存草稿」可用：不需要先选分类和标签，保存后自动进入这篇草稿的编辑地址，
  不会每次保存都新建一篇；只会建草稿，不会产生空名字的分类
- 文章页运行时 description / og:* / twitter:card 与 canonical
- 浏览器冒烟测试（Playwright）：首页 → 文章详情、移动端顶栏、后台登录、站点级输出
- 后台仪表盘、站内通知、登录日志、说说、访客地域与访问趋势（前几轮完成，此版本一并发布）

### 修复

- 草稿会出现在推荐列表与「上一篇」；留言头像取错字段
- 后台列表里被转义的中文文本；详情页 `next()` 废弃用法
- 入口 HTML 被长缓存，发版后浏览器还在加载旧页面；现在入口 no-cache，带哈希资源仍缓存 7 天
- 弹窗点外部关不掉（遮罩上的 `click.self` 被中间层挡住），抽屉关闭后仍能被 Tab 到
- 注册验证邮件的链接改用 `SITE_URL` / 请求域名拼接，docker 部署不再发出 localhost:8765 的死链
- SQLite 绝对路径 DSN 丢失 WAL / busy_timeout；后台请求失败时提示不明确
- nginx `X-Forwarded-Proto` 误写成 `$remote_addr`
- CI 的 Docker 冒烟在新版 Docker 上取不到默认 bridge 的 IP（改用自定义网络）
- 依赖升级到无已知漏洞的版本（Go 1.26.11、x/net 0.62.0 等）

### 工程化

- 后端 8 个包、前台 215 条、后台 165 条测试；`gofmt` / `go vet` / Swagger 一致性纳入 CI
- CI 增加完整 compose 栈的权限不变式校验与 Playwright 冒烟，main 通过后才发布 GHCR 镜像
