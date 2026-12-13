---
title: Gin 中间件是怎么串起来的
date: 2026-01-04 09:00:00
category: 后端
tags: [Go, Gin]
series: Go 进阶
series_order: 1
---

Gin 的中间件本质上是一个 `HandlerFunc` 切片，通过 `c.Next()` 驱动索引前进。

```go
func (c *Context) Next() {
	c.index++
	for c.index < int8(len(c.handlers)) {
		c.handlers[c.index](c)
		c.index++
	}
}
```

理解这一点，就能理解为什么 `c.Abort()` 只是把索引推到末尾。

> 中间件不要做耗时操作，除非你清楚它在哪一步执行。
