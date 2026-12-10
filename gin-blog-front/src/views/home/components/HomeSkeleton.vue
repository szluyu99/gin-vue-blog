<script setup>
/*
首页首屏骨架

文章接口回来之前, 封面下面是整片空白; 内容一到位啪地出现, 落差很大。
这里按首页真实的版式(封面故事 + 两篇精选)占住位置, 回来时基本不跳。
 */
</script>

<template>
  <div class="animate-pulse space-y-5" aria-busy="true" aria-live="polite" data-home-skeleton>
    <span class="sr-only">加载中</span>
    <!-- 封面故事: 和 ArticleCard 的 hero 同样左图右文 -->
    <div class="theme-card grid overflow-hidden lg:grid-cols-[1.15fr_1fr]">
      <div class="aspect-21/9 bg-surface-soft lg:aspect-auto lg:h-full lg:min-h-[260px]" />
      <div class="p-5 space-y-3 md:p-8">
        <div class="h-4 w-1/2 rounded bg-surface-soft" />
        <div class="h-8 w-4/5 rounded bg-surface-soft" />
        <div class="h-8 w-3/5 rounded bg-surface-soft" />
        <div class="h-4 w-full rounded bg-surface-soft" />
        <div class="h-4 w-11/12 rounded bg-surface-soft" />
      </div>
    </div>
    <!-- 两篇精选: 和 FeaturedCard 同样上图下文 -->
    <div class="grid gap-5 md:grid-cols-2">
      <div v-for="i of 2" :key="i" class="theme-card overflow-hidden">
        <div class="aspect-16/10 bg-surface-soft" />
        <div class="p-5 space-y-2.5">
          <div class="h-4 w-1/3 rounded bg-surface-soft" />
          <div class="h-6 w-4/5 rounded bg-surface-soft" />
          <div class="h-4 w-full rounded bg-surface-soft" />
        </div>
      </div>
    </div>
  </div>
</template>
