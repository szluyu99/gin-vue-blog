---
title: 用 Markdown 写，导出成静态站
date: 2026-01-06 10:00:00
updated: 2026-01-07
category: 工程化
tags: [静态站, 博客]
series: 静态站实践
series_order: 1
---

这个站点的文章都是 `content/posts/` 下的 Markdown 文件。

## 为什么这么做

- 写完就能看，不用起数据库
- 导出的是 JSON，页面逻辑和动态站完全一样
- 部署只需要一个静态文件服务器

## 导出命令

```bash
cd gin-blog-front
pnpm build:static:content
```

产物在 `gin-blog-front/dist-static-content/`，直接丢到任何静态托管上就行。
