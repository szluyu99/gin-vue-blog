import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// 添加到主屏幕依赖首页 <head> 里的 manifest / apple-touch-icon,
// 以及 manifest 里声明的 PNG 图标真的存在。缺一个都不会报错, 只是安卓 / iOS
// 上的图标变成网页截图或直接用系统默认方块, 平时很难发现。
describe('添加到主屏幕', () => {
  const root = resolve(__dirname, '..')
  const html = readFileSync(resolve(root, 'index.html'), 'utf-8')
  const manifest = JSON.parse(readFileSync(resolve(root, 'public/site.webmanifest'), 'utf-8'))
  const publicFile = src => resolve(root, 'public', src.replace(/^\//, ''))

  it('首页声明了 manifest 和 iOS 主屏图标', () => {
    expect(html).toContain('<link rel="manifest" href="/site.webmanifest">')
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">')
    expect(existsSync(publicFile('/icons/apple-touch-icon.png'))).toBe(true)
  })

  // 地址都相对 manifest 自身解析: 部署在子路径 (GitHub Pages 的 /gin-vue-blog/、静态站) 时,
  // 写成 /icons/... 会去站点根目录找, 图标 404, 主屏打开也跳到别人的根目录
  it('manifest 里的地址都是相对路径, 子路径部署也能用', () => {
    expect(manifest.start_url).toBe('./')
    expect(manifest.scope).toBe('./')
    const urls = [
      ...manifest.icons.map(icon => icon.src),
      ...manifest.shortcuts.flatMap(shortcut => [shortcut.url, ...(shortcut.icons ?? []).map(icon => icon.src)]),
    ]
    for (const url of urls) {
      expect(url.startsWith('/'), url).toBe(false)
      expect(/^[a-z]+:/i.test(url), url).toBe(false)
    }
  })

  it('manifest 是独立窗口模式且覆盖安卓要求的两种图标尺寸', () => {
    expect(manifest.display).toBe('standalone')
    expect(manifest.theme_color).toBe('#f4f8fd')

    const sizes = manifest.icons.map(icon => icon.sizes)
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']))
    for (const icon of manifest.icons) {
      // 安卓的安装条件要求 PNG, SVG 图标不会被采用
      expect(icon.type).toBe('image/png')
      expect(existsSync(publicFile(icon.src)), icon.src).toBe(true)
      expect(statSync(publicFile(icon.src)).size).toBeGreaterThan(1024)
    }
  })

  // 长按主屏图标可以直接进常用的几个页面; 地址必须站内, 声明的图标要真的存在
  it('manifest 声明了主屏快捷方式', () => {
    expect(manifest.shortcuts).toHaveLength(3)
    for (const shortcut of manifest.shortcuts) {
      expect(shortcut.name).toBeTruthy()
      expect(shortcut.url.startsWith('./')).toBe(true)
      for (const icon of shortcut.icons ?? []) {
        expect(existsSync(publicFile(icon.src)), icon.src).toBe(true)
      }
    }
    const urls = manifest.shortcuts.map(shortcut => shortcut.url)
    expect(new Set(urls).size).toBe(urls.length)
  })
})
