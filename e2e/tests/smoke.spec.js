import { expect, test } from '@playwright/test'

const adminBaseURL = process.env.ADMIN_BASE_URL || '/admin/'
const adminUser = process.env.ADMIN_USER || 'admin'
const adminPassword = process.env.ADMIN_PASSWORD || '123456'

// 严格的 script-src 上线后, 内联脚本或没放行的第三方资源会在控制台报 CSP 违规。
// 冒烟测试顺带守住这条: 以后谁往 index.html 塞一段内联脚本会直接红。
function watchCsp(page) {
  const violations = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /Content Security Policy/i.test(msg.text())) {
      violations.push(msg.text())
    }
  })
  return violations
}

test('首页加载文章列表, 点进详情能看到正文', async ({ page }) => {
  const csp = watchCsp(page)
  await page.goto('/')

  // 首页的卡片是异步拉的, 等到第一个文章链接出现
  const firstArticle = page.locator('a[href^="/article/"]').first()
  await expect(firstArticle).toBeVisible()

  const href = await firstArticle.getAttribute('href')
  expect(href).toMatch(/^\/article\/\d+/)

  await page.goto(href)
  await expect(page).toHaveURL(/\/article\/\d+/)

  // 正文由 marked 渲染进 .prose, 空内容说明接口或渲染挂了
  const content = page.locator('main .prose').first()
  await expect(content).toBeVisible()
  expect((await content.innerText()).trim().length).toBeGreaterThan(0)
  expect(csp, csp.join('\n')).toEqual([])
})

test('文章详情输出 JSON-LD, 且不被 CSP 挡掉', async ({ page }) => {
  const csp = watchCsp(page)
  await page.goto('/article/1')

  // 结构化数据是 JS 动态插进 head 的; 严格 CSP 下也要能留下来
  const script = page.locator('script#gvb-structured-data')
  await expect(script).toHaveCount(1)
  const data = JSON.parse(await script.textContent())
  const items = Array.isArray(data) ? data : [data]

  const posting = items.find(item => item['@type'] === 'BlogPosting')
  expect(posting, '应输出 BlogPosting').toBeTruthy()
  expect(posting.headline.length).toBeGreaterThan(0)
  expect(posting.url).toContain('/article/1')

  const breadcrumb = items.find(item => item['@type'] === 'BreadcrumbList')
  expect(breadcrumb, '应输出 BreadcrumbList').toBeTruthy()
  expect(breadcrumb.itemListElement.length).toBeGreaterThan(0)
  expect(csp, csp.join('\n')).toEqual([])
})

test('导航下拉在鼠标缓慢移入时不会消失', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const csp = watchCsp(page)
  await page.goto('/')

  const discover = page.locator('nav button', { hasText: '发现' }).first()
  await discover.hover()
  const submenu = page.locator('ul.menus-submenu').filter({ hasText: '归档' })
  await expect(submenu).toBeVisible()

  // 按钮和面板之间有 10px 间距: 桥没挂对时, 鼠标经过这里 hover 就断了, 面板消失
  const box = await discover.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height + 4)
  await expect(submenu).toBeVisible()

  // 再进到面板内部, 确认子项真的可以点
  await page.mouse.move(box.x + box.width / 2, box.y + box.height + 40)
  await expect(submenu).toBeVisible()
  await expect(submenu.getByText('归档')).toBeVisible()
  expect(csp, csp.join('\n')).toEqual([])
})

test('前台登录后 token 不进 localStorage, cookie 是 HttpOnly', async ({ page, context }) => {
  await page.goto('/')

  // 桌面端顶栏的登录入口(改成 button 后不再是无 href 的 a)
  await page.locator('button.menu-btn', { hasText: '登录' }).first().click()
  await page.getByPlaceholder('用户名', { exact: true }).fill(adminUser)
  await page.getByPlaceholder('密码', { exact: true }).fill(adminPassword)
  // 顶栏和弹框里都有「登录」按钮, 限定在弹框里点, 否则 Playwright 严格模式会报两个
  await page.getByRole('dialog', { name: '登录' }).getByRole('button', { name: '登录', exact: true }).click()

  // 登录成功后弹框关掉, 说明接口返回成功
  await expect(page.getByPlaceholder('密码', { exact: true })).toBeHidden()

  const stored = await page.evaluate(() => localStorage.getItem('gvb_blog_user') || '')
  expect(stored).toContain('"loggedIn":true')
  expect(stored).not.toContain('token')

  const tokenCookie = (await context.cookies()).find(c => c.name === 'gvb_token')
  expect(tokenCookie).toBeTruthy()
  expect(tokenCookie.httpOnly).toBe(true)
})

// 移动端顶栏的 0×0 按钮: 单测和 build 都发现不了, 只有真实布局能抓到。
// 390×844 是 iPhone 14 的逻辑分辨率
test.describe('移动端', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('顶栏菜单按钮可见且能打开侧边栏', async ({ page }) => {
    const csp = watchCsp(page)
    await page.goto('/')

    const menuButton = page.getByRole('button', { name: '打开菜单' })
    await expect(menuButton).toBeVisible()
    await expect(menuButton).toHaveAttribute('aria-expanded', 'false')

    const box = await menuButton.boundingBox()
    expect(box.width).toBeGreaterThan(0)
    expect(box.height).toBeGreaterThan(0)

    await menuButton.click()
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true')
    // 侧边栏里的归档入口可见, 说明抽屉确实打开了
    await expect(page.locator('a[href="/archives"]:visible').first()).toBeVisible()
    expect(csp, csp.join('\n')).toEqual([])
  })

  // 主题: 顶栏调色板打开面板, 选风格后写进 <html data-style>, 刷新后由 /js/theme.js
  // 在首屏前恢复(不经过 Vue), 所以刷新后第一时间读到的就该是新风格
  test('主题面板切换风格, 刷新后保持', async ({ page }) => {
    const csp = watchCsp(page)
    await page.goto('/')

    await page.getByRole('button', { name: '主题设置' }).first().click()
    const panel = page.getByRole('dialog', { name: '主题设置' })
    await expect(panel).toBeVisible()
    await panel.getByRole('radio', { name: /极光/ }).click()
    await expect(page.locator('html')).toHaveAttribute('data-style', 'aurora')

    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-style', 'aurora')
    // 主色变量真的换了: 极光是紫色 108 72 255
    const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--c-primary').trim())
    expect(primary).toBe('108 72 255')
    expect(csp, csp.join('\n')).toEqual([])
  })

  test('文章目录抽屉能打开, 点一节后自动收起', async ({ page }) => {
    const csp = watchCsp(page)
    // 第 1 篇是种子文章, 正文里有多级标题
    await page.goto('/article/1')

    const button = page.getByRole('button', { name: '目录', exact: true })
    await expect(button).toBeVisible()
    await button.click()

    const dialog = page.getByRole('dialog', { name: '文章目录' })
    await expect(dialog).toBeVisible()
    const firstItem = dialog.locator('li').first()
    await expect(firstItem).toBeVisible()
    await firstItem.click()

    // 抽屉点完自动关闭, 否则会一直挡住正文
    await expect(dialog).toBeHidden()
    expect(csp, csp.join('\n')).toEqual([])
  })
})

test('后台登录后进入仪表盘', async ({ page }) => {
  const csp = watchCsp(page)
  await page.goto(adminBaseURL)
  await expect(page).toHaveURL(/\/login/)

  await page.getByPlaceholder('用户名', { exact: true }).fill(adminUser)
  await page.getByPlaceholder('密码', { exact: true }).fill(adminPassword)
  await page.getByRole('button', { name: '登录' }).click()

  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 })
  // 仪表盘上的固定模块, 比断言某个接口返回更能说明页面真的渲染了
  await expect(page.getByText('访问趋势')).toBeVisible()

  // 顶栏主题面板: 换主色 + 深色, 刷新后保持
  await page.getByRole('button', { name: '主题设置' }).click()
  await page.getByRole('radio', { name: '极光' }).click()
  await page.getByRole('radio', { name: '深色' }).click()
  await page.reload()
  await expect(page.getByText('访问趋势')).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/dark/)
  const primary = await page.evaluate(() => document.documentElement.style.getPropertyValue('--primary-rgb'))
  expect(primary).toBe('160 140 255')
  expect(csp, csp.join('\n')).toEqual([])
})

test('登录下发 HttpOnly cookie, 且能直接用这个 cookie 鉴权', async ({ request }) => {
  // 浏览器不再把 token 存 localStorage: 登录后凭据应该是 HttpOnly cookie,
  // 后面的接口靠浏览器自动带上它。这条从后端行为上锁住这个约定
  const login = await request.post('/api/login', {
    data: { username: adminUser, password: adminPassword },
  })
  expect((await login.json()).code).toBe(0)

  const setCookie = (login.headers()['set-cookie'] || '').toLowerCase()
  expect(setCookie).toContain('gvb_token=')
  expect(setCookie).toContain('httponly')
  expect(setCookie).toContain('samesite=lax')

  // APIRequestContext 自带 cookie jar, 这里相当于浏览器自动带 cookie
  const me = await request.get('/api/user/info')
  expect((await me.json()).code).toBe(0)
})

test('点赞只接受 POST, GET 不再能改状态', async ({ request }) => {
  const login = await request.post('/api/login', {
    data: { username: adminUser, password: adminPassword },
  })
  expect((await login.json()).code).toBe(0)

  // 点一下再点一下, 恢复原状; 都走 POST + cookie
  const like = await request.post('/api/front/article/like/1')
  expect((await like.json()).code).toBe(0)
  const unlike = await request.post('/api/front/article/like/1')
  expect((await unlike.json()).code).toBe(0)

  // 状态变更接口不再注册 GET, 跨站图片/链接没法顺带触发
  const viaGet = await request.get('/api/front/article/like/1')
  expect(viaGet.status()).toBe(404)
})

test('后台批量导出: 未登录拿不到, 登录后是 zip', async ({ request }) => {
  // 后台接口先过鉴权, 业务错误统一 HTTP 200 + code
  const anonymous = await request.post('/api/article/export', { data: [1] })
  expect((await anonymous.json()).code).toBe(1201)

  const login = await request.post('/api/login', {
    data: { username: adminUser, password: adminPassword },
  })
  expect((await login.json()).code).toBe(0)

  const resp = await request.post('/api/article/export', { data: [1] })
  expect(resp.status()).toBe(200)
  expect(resp.headers()['content-type']).toContain('application/zip')
  expect(resp.headers()['content-disposition']).toContain('.zip')

  // 本地文件头 "PK\x03\x04": 确认返回的是真的压缩包而不是 JSON 错误
  const body = await resp.body()
  expect(body.subarray(0, 4).toString('hex')).toBe('504b0304')
})

test('首页响应头: 安全头与入口不缓存', async ({ request }) => {
  // dev server 没有 nginx, 这条只在 compose 起来的环境里跑
  test.skip(!process.env.CI, '只在 nginx 环境校验')

  const resp = await request.get('/')
  const headers = resp.headers()
  const csp = headers['content-security-policy'] || ''
  expect(csp).toContain("script-src 'self'")
  expect(csp).toContain("object-src 'none'")
  expect(csp).not.toContain("'unsafe-eval'")

  expect(headers['x-content-type-options']).toBe('nosniff')
  expect(headers['x-frame-options']).toBe('SAMEORIGIN')
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
  expect(headers['permissions-policy']).toContain('camera=()')

  // 入口 HTML 不能缓存: 发版后它引用的资源名会变, 缓存旧页面等于白屏
  expect(headers['cache-control'] || '').toContain('no-cache')

  // 带内容哈希的 js/css 仍然是长缓存 (字体也一样, 见下)
  const html = await resp.text()
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
  expect(asset, '首页应引用 /assets 下的脚本').toBeTruthy()
  const assetResp = await request.get(asset)
  expect(assetResp.headers()['cache-control'] || '').toContain('max-age=31536000')

  // 字体文件名同样带哈希, 原来不匹配 js|css 的正则, 每次访问都要回源协商
  const css = html.match(/href="(\/assets\/[^"]+\.css)"/)?.[1]
  expect(css, '首页应引用 /assets 下的样式').toBeTruthy()
  const cssBody = await (await request.get(css)).text()
  const font = cssBody.match(/url\(["']?(\/assets\/[^)"']+\.woff2)/)?.[1]
  expect(font, '样式里应引用 /assets 下的字体').toBeTruthy()
  const fontResp = await request.get(font)
  expect(fontResp.headers()['cache-control'] || '').toContain('max-age=31536000')
})

test('sitemap / RSS / robots.txt 可访问', async ({ request }) => {
  const cases = [
    ['/sitemap.xml', '<urlset'],
    ['/rss.xml', '<rss'],
    ['/robots.txt', 'Sitemap:'],
  ]

  for (const [path, marker] of cases) {
    const resp = await request.get(path)
    expect(resp.status(), `${path} 应返回 200`).toBe(200)
    expect(await resp.text(), `${path} 内容不对`).toContain(marker)
  }
})

// 搜索引擎爬虫访问文章详情时, nginx 按 UA 转发到后端的 HTML 快照;
// 手机 UA 里带 "CUBOT" 的也含 "bot", 不能被泛化的 bot 规则误伤。
test('爬虫拿到文章 HTML 快照, 手机浏览器仍拿 SPA', async ({ request }) => {
  const crawler = await request.get('/article/1', {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)' },
  })
  expect(crawler.status()).toBe(200)
  expect(crawler.headers()['content-type']).toContain('text/html')

  const snapshot = await crawler.text()
  expect(snapshot).toContain('<h1>')
  expect(snapshot).toContain('rel="canonical"')
  expect(snapshot).not.toContain('<div id="app">')

  // 分类 / 标签页同理: 爬虫拿到文章入口列表, 不是空壳
  for (const path of ['/categories/1', '/tags/1']) {
    const list = await request.get(path, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)' },
    })
    expect(list.status(), path).toBe(200)
    const html = await list.text()
    expect(html, path).toContain('<h1>')
    expect(html, path).toContain('rel="canonical"')
    expect(html, path).not.toContain('<div id="app">')
  }

  // 说说列表 / 详情: sitemap 收录了 /talks 与 /talk/<id>, 爬虫同样要拿快照
  const crawlerHeaders = { 'User-Agent': 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)' }
  const talks = await request.get('/talks', { headers: crawlerHeaders })
  expect(talks.status(), '/talks').toBe(200)
  const talksHtml = await talks.text()
  expect(talksHtml).toContain('<h1>')
  expect(talksHtml).not.toContain('<div id="app">')

  // 列表里有公开说说时顺带验证详情快照; 种子数据没有公开说说时只验证列表
  const talkPath = talksHtml.match(/href="[^"]*(\/talk\/\d+)"/)?.[1]
  if (talkPath) {
    const talk = await request.get(talkPath, { headers: crawlerHeaders })
    expect(talk.status(), talkPath).toBe(200)
    const talkHtml = await talk.text()
    expect(talkHtml).toContain('<h1>')
    expect(talkHtml).toContain('rel="canonical"')
    expect(talkHtml).not.toContain('<div id="app">')
  }

  // 其余 sitemap 固定页: 首页 / 归档 / 分类 / 标签索引 / 友链 / 关于 / 留言,
  // 爬虫都应拿到带 <h1> 和 canonical 的 HTML 快照, 而不是 SPA 空壳
  for (const path of ['/', '/archives', '/categories', '/tags', '/links', '/about', '/message']) {
    const page = await request.get(path, { headers: crawlerHeaders })
    expect(page.status(), path).toBe(200)
    const html = await page.text()
    expect(html, path).toContain('<h1>')
    expect(html, path).toContain('rel="canonical"')
    expect(html, path).not.toContain('<div id="app">')
  }

  const phone = await request.get('/article/1', {
    headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36' },
  })
  expect(phone.status()).toBe(200)
  expect(await phone.text()).toContain('<div id="app">')
})
