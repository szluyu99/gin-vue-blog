<script setup>
import { NBreadcrumb, NBreadcrumbItem } from 'naive-ui'
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { renderIcon } from '@/utils'

const route = useRoute()

// 只保留有标题的层级: 前端路由里目录级的父路由只有 path, 没有 meta.title
const crumbs = computed(() => route.matched.filter(item => !!item.meta?.title))

function getIcon(meta) {
  if (meta?.icon) {
    return renderIcon(meta.icon, { size: 18 })
  }
  return null
}
</script>

<template>
  <NBreadcrumb>
    <!-- 用 RouterLink 而不是给 NBreadcrumbItem 挂 @click: 后者渲染出来是普通
         span, 键盘聚焦不到, 也没法中键新开或复制链接 -->
    <NBreadcrumbItem v-for="(item, index) in crumbs" :key="item.path">
      <RouterLink
        :to="item.path"
        class="inline-flex items-center gap-1 hover:text-primary"
        :aria-current="index === crumbs.length - 1 ? 'page' : undefined"
      >
        <component :is="getIcon(item.meta)" />
        {{ item.meta?.title }}
      </RouterLink>
    </NBreadcrumbItem>
  </NBreadcrumb>
</template>
