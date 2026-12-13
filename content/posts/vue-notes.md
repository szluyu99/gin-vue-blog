---
title: Vue3 组合式 API 的取舍
date: 2026-01-02 15:30:00
category: 前端
tags: [Vue, 工程化]
series: 静态站实践
series_order: 2
---

组合式 API 解决的核心问题是**逻辑复用**，而不是少写几行代码。

## 什么时候抽 composable

- 同一段逻辑在两个以上组件里出现
- 逻辑本身有独立的生命周期

不满足这两条时，直接写在组件里更好读。

## 一个小例子

```js
export function useCounter(initial = 0) {
  const count = ref(initial)
  const inc = () => count.value++
  return { count, inc }
}
```
