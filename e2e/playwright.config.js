import { defineConfig } from '@playwright/test'

// 默认打 docker compose 起来的整站 (80 端口)。本地对 dev server 跑时用
// E2E_BASE_URL / ADMIN_BASE_URL 指过去即可。
const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1'

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  // 冒烟测试要的是"稳定的信号": CI 上偶发一次超时重跑一次,
  // 连续两次失败才说明真的有问题
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    locale: 'zh-CN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
