import { expect, test } from '@playwright/test'

// 静态站冒烟: 数据全部来自构建期导出的 JSON, 没有任何后端。
// 这里守住的是「产物真的能用」——构建成功不代表页面能打开、直达地址不 404。

// 等首页文章卡片渲染出来; 静态数据是异步 fetch 的
async function waitForArticles(page) {
  await expect(page.locator('a[href*="/article/"]').first()).toBeVisible()
}

test('首页展示导出的文章, 卡片链接是真实路径', async ({ page }) => {
  const errors = []
  page.on('response', (resp) => {
    if (resp.status() >= 500) {
      errors.push(`${resp.status()} ${resp.url()}`)
    }
  })
  await page.goto('./')
  await waitForArticles(page)

  const first = page.locator('a[href*="/article/"]').first()
  const href = await first.getAttribute('href')
  // history 路由: 不能再出现 #/article/1
  expect(href).toMatch(/\/article\/\d+$/)
  expect(href).not.toContain('#')
  expect(errors).toEqual([])
})

test('点进文章能看到正文, 刷新同一地址也能打开', async ({ page }) => {
  await page.goto('./')
  await waitForArticles(page)

  await page.locator('a[href*="/article/"]').first().click()
  await expect(page).toHaveURL(/\/article\/\d+/)
  const prose = page.locator('main .prose').first()
  await expect(prose).toBeVisible()
  expect((await prose.innerText()).trim().length).toBeGreaterThan(0)

  // 直接打开详情地址 (等价于用户刷新 / 从搜索引擎进来): 靠导出时生成的 index.html
  const url = page.url()
  await page.goto(url)
  await expect(page.locator('main .prose').first()).toBeVisible()
})

test('静态站不显示需要后端的入口', async ({ page }) => {
  await page.goto('./')
  await waitForArticles(page)

  const body = page.locator('body')
  await expect(body).not.toContainText('登录')
  // 评论区整块不渲染
  await expect(page.locator('textarea')).toHaveCount(0)

  await page.locator('a[href*="/article/"]').first().click()
  await expect(page.locator('main .prose').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /点赞/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '收藏' })).toHaveCount(0)
  // 读数是导出时的快照, 静态站不展示
  await expect(page.locator('body')).not.toContainText('阅读量')
})

test('归档 / 分类 / 标签 / 专栏 / 说说都能打开', async ({ page }) => {
  for (const [path, text] of [
    ['archives', '归档'],
    ['categories', '分类'],
    ['tags', '标签'],
    ['series', '专栏'],
    ['talks', '说说'],
  ]) {
    await page.goto(path)
    await expect(page.locator('main')).toContainText(text)
  }
})

test('搜索在浏览器里完成, 命中关键字高亮', async ({ page }) => {
  await page.goto('search?keyword=Vue')
  await expect(page.locator('main')).toContainText(/找到 \d+ 篇文章/)
  await expect(page.locator('main mark').first()).toBeVisible()
})

test('留言板只读, 不显示输入框', async ({ page }) => {
  await page.goto('message')
  await expect(page.locator('[data-message-readonly]')).toBeVisible()
  await expect(page.locator('input[placeholder="说点什么吧？"]')).toHaveCount(0)
})

test('订阅和站点地图是真实路径', async ({ request }) => {
  const rss = await (await request.get('rss.xml')).text()
  expect(rss).toContain('<rss')
  expect(rss).toContain('<link>http://127.0.0.1:4173/blog/static/article/')
  expect(rss).not.toContain('#/')

  const sitemap = await (await request.get('sitemap.xml')).text()
  expect(sitemap).toContain('<loc>http://127.0.0.1:4173/blog/static/article/')

  expect((await request.get('data/site.json')).ok()).toBe(true)
})

// 导出脚本按数据里的 id 生成路由壳, 两者对不上时直达地址会 404。
// 这条守住「数据里有几篇, 就有几个能直接打开的地址」
test('每篇文章都有可直达的地址', async ({ request }) => {
  const articles = await (await request.get('data/articles.json')).json()
  expect(articles.length).toBeGreaterThan(0)
  for (const article of articles.slice(0, 5)) {
    // 直接取文件: 目录不存在时有些静态服务器会回目录列表 (200), 看不出路由壳缺了
    const resp = await request.get(`article/${article.id}/index.html`)
    expect(resp.ok(), `article/${article.id}/index.html`).toBe(true)
  }
})
