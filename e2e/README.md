# 端到端冒烟测试

11 条用例，跑在 `deploy/bootstrap.sh` 起完整 compose 栈（或 `./dev.sh`）之后：

1. 首页能拉到文章列表，进详情能看到非空正文
2. 文章详情输出 `BlogPosting` / `BreadcrumbList` JSON-LD，严格 CSP 下也能读出来
3. 前台登录后 token 不进 localStorage，cookie 是 HttpOnly + SameSite=Lax
4. 点赞只接受 POST，GET 不再能改状态
5. 后台批量导出：未登录只拿业务错误码，登录后返回真 zip
6. 后台用初始管理员账号登录后能进仪表盘
7. 首页安全响应头齐全，入口 HTML 不缓存、带哈希资源长缓存
8. 移动端视口下顶栏菜单按钮不是 0×0，且点击能打开侧边栏
   （2026 年修过一次移动端按钮塌成 0×0 的真 bug，单测抓不到）
9. 移动端文章目录抽屉能打开，点一节后自动收起
10. `/sitemap.xml`、`/rss.xml`、`/robots.txt` 能返回预期内容（顺带验证 nginx 转发）
11. 登录接口下发 HttpOnly cookie，且能直接用这个 cookie 调受保护接口

页面用例还会收集控制台里的 CSP 违规：`script-src` 设为 `'self'` 之后，谁再往
`index.html` 里塞内联脚本、或者第三方资源没加进白名单，这里会直接失败。

CI 里由 `deploy` job 执行，测试失败会上传 `playwright-report/`。

## 本地运行

对着 `./dev.sh` 起的栈跑：

```bash
cd e2e
npm install
npx playwright install chromium

E2E_BASE_URL=http://localhost:8888 \
ADMIN_BASE_URL=http://localhost:8889/ \
npm test
```

默认值面向 compose（`http://127.0.0.1`，后台在 `/admin/`，账号 `admin` / `123456`）。
`ADMIN_USER` / `ADMIN_PASSWORD` 可以覆盖，CI 用的是 bootstrap 生成的初始密码。
