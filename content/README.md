# 用 Markdown 写博客，导出成静态站

这个目录是「不要后端」的写法：文章、关于页、友链、说说都是普通文件，
构建时导出成 JSON，前台照常渲染。导出命令：

```bash
cd gin-blog-front
pnpm build:static:content            # 产物在 gin-blog-front/dist-static-content/
```

或者只导出数据、自己接到别的构建流程里：

```bash
node scripts/export-static-data.mjs --content content --out dist/data \
  --site-url https://example.com/blog/
```

`--site-url` 决定 RSS / sitemap 里的绝对地址，也决定要不要生成这两个文件。

## 目录结构

```text
content/
├── blog.config.json   # 站点名称、作者、备案号等
├── about.md           # 关于页，正文是 Markdown
├── links.json         # 友链，可选
├── series.json        # 专栏封面，可选
├── talks.md           # 说说，用单独一行 --- 分隔，可选
└── posts/             # 文章，可以再分子目录
    └── hello.md
```

## 文章的文件头

```markdown
---
title: 标题不写就用正文第一个一级标题
date: 2026-01-02 10:00:00
updated: 2026-01-03
category: 后端
tags: [Go, SQL]
cover: images/page/cover.webp
desc: 列表和 RSS 里的摘要，不写就取正文前 80 个字
series: Go 进阶
series_order: 1
draft: false
id: 42
---

正文……
```

- `date` 不写会用文件修改时间，同时打印一条提示
- `draft: true` 的文章不导出
- 文章的 `id` 默认按发布时间从小到大编号，新写的文章往后排，已有地址不会变；
  想固定地址（例如从别的博客迁过来）就在文件头写 `id`
- `cover` 写 `images/xxx` 会跟随部署路径，写 `https://` 原样使用
- 没有阅读量、评论、点赞：静态站上这些入口本来就不显示，相关字段是 0

## blog.config.json

只写想覆盖的字段，都有默认值：

```json
{
  "website_name": "我的博客",
  "website_author": "我",
  "website_intro": "一句话介绍",
  "website_notice": "公告",
  "website_createtime": "2024-01-01",
  "website_record": "备案号",
  "website_avatar": "images/config/user_avatar.webp",
  "github": "https://github.com/you",
  "gitee": "",
  "qq": ""
}
```

## 友链 links.json

```json
[
  { "name": "Vue", "avatar": "", "address": "https://cn.vuejs.org", "intro": "渐进式框架" }
]
```

## 说说 talks.md

每段一条，用单独一行 `---` 分隔；想指定时间就在段首写文件头：

```markdown
新版说说上线了。

---

---
date: 2026-01-05 09:30:00
---
把评论的 N+1 顺手改掉了。
```

## 专栏 series.json

```json
{ "Go 进阶": { "cover": "images/page/cover.webp" } }
```
