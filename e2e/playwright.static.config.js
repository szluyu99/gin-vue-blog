import { defineConfig } from '@playwright/test'

// 纯静态站冒烟: 由 CI 用 build:static 的产物起一个普通静态服务器,
// 地址带子路径 (/blog/static/), 和真实部署一致
const baseURL = process.env.E2E_STATIC_BASE_URL || 'http://127.0.0.1:4173/blog/static/'

export default defineConfig({
  testDir: './tests-static',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-static' }]] : 'list',
  use: {
    baseURL,
    locale: 'zh-CN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
