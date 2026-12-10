// Lighthouse 性能预算: CI 里跑完首页和文章详情后比对这里
// 阈值故意留得比本地实测松一些 (CI 机器和演示站图片走外网), 只拦截明显回退
import { readFileSync } from 'node:fs'

// CI 是共享的 2 核机器, TBT 和总分比本地高不少 (实测 TBT 600ms+ 也会偶尔出现),
// 阈值按「明显回退」定, 不追求和本地数字一致
const BUDGET = {
  performance: 0.55, // 性能分
  lcp: 6500, // 最大内容绘制 ms
  cls: 0.1, // 累计布局偏移
  tbt: 1200, // 总阻塞时间 ms
}

const files = process.argv.slice(2)
if (!files.length) {
  console.error('用法: node lighthouse-budget.mjs <lighthouse json>[...]')
  process.exit(1)
}

let failed = false

for (const file of files) {
  const report = JSON.parse(readFileSync(file, 'utf8'))
  const path = (() => {
    try {
      return new URL(report.finalUrl).pathname
    }
    catch {
      return file
    }
  })()
  const score = report.categories?.performance?.score ?? 0
  const lcp = report.audits?.['largest-contentful-paint']?.numericValue ?? 0
  const cls = report.audits?.['cumulative-layout-shift']?.numericValue ?? 0
  const tbt = report.audits?.['total-blocking-time']?.numericValue ?? 0

  const checks = [
    ['性能分', score, BUDGET.performance, v => (v * 100).toFixed(0), v => v >= BUDGET.performance],
    ['LCP', lcp, BUDGET.lcp, v => `${Math.round(v)}ms`, v => v <= BUDGET.lcp],
    ['CLS', cls, BUDGET.cls, v => v.toFixed(3), v => v <= BUDGET.cls],
    ['TBT', tbt, BUDGET.tbt, v => `${Math.round(v)}ms`, v => v <= BUDGET.tbt],
  ]

  console.log(`\n${path}`)
  for (const [name, value, budget, format, pass] of checks) {
    const ok = pass(value)
    if (!ok) {
      failed = true
    }
    const limit = name === '性能分' ? (budget * 100).toFixed(0) : (name === 'CLS' ? budget : `${budget}ms`)
    console.log(`  ${ok ? '✓' : '✗'} ${name}: ${format(value)} (预算 ${limit})`)
  }
}

if (failed) {
  console.error('\n性能预算未通过: 检查是否新增了阻塞资源 / 大图 / 布局偏移')
  process.exit(1)
}
