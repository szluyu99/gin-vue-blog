import { expect, test } from '@playwright/test'

const adminBaseURL = process.env.ADMIN_BASE_URL || '/admin/'
const adminUser = process.env.ADMIN_USER || 'admin'
const adminPassword = process.env.ADMIN_PASSWORD || '123456'

test('首页加载文章列表, 点进详情能看到正文', async ({ page }) => {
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
})

// 移动端顶栏的 0×0 按钮: 单测和 build 都发现不了, 只有真实布局能抓到。
// 390×844 是 iPhone 14 的逻辑分辨率
test.describe('移动端', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('顶栏菜单按钮可见且能打开侧边栏', async ({ page }) => {
    await page.goto('/')

    const menuButton = page.locator('button:has([class*="i-ic:sharp-menu"])')
    await expect(menuButton).toBeVisible()

    const box = await menuButton.boundingBox()
    expect(box.width).toBeGreaterThan(0)
    expect(box.height).toBeGreaterThan(0)

    await menuButton.click()
    // 侧边栏里的归档入口可见, 说明抽屉确实打开了
    await expect(page.locator('a[href="/archives"]:visible').first()).toBeVisible()
  })
})

test('后台登录后进入仪表盘', async ({ page }) => {
  await page.goto(adminBaseURL)
  await expect(page).toHaveURL(/\/login/)

  await page.getByPlaceholder('用户名').fill(adminUser)
  await page.getByPlaceholder('密码').fill(adminPassword)
  await page.getByRole('button', { name: '登录' }).click()

  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 })
  // 仪表盘上的固定模块, 比断言某个接口返回更能说明页面真的渲染了
  await expect(page.getByText('访问趋势')).toBeVisible()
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
