<script setup>
const { lastArticle, nextArticle } = defineProps({
  lastArticle: {},
  nextArticle: {},
})
</script>

<template>
  <!-- 文字链接而不是两张压暗的大图: 读到这里读者的注意力在文字上, 大图会喧宾夺主 -->
  <nav class="grid gap-3 border-y border-line py-5 sm:grid-cols-2" aria-label="上一篇和下一篇">
    <RouterLink
      v-if="lastArticle.id"
      :to="`/article/${lastArticle.id}`"
      class="group min-w-0"
    >
      <div class="flex items-center text-xs color-muted">
        <span class="i-mdi:arrow-left mr-1" aria-hidden="true" />上一篇
      </div>
      <div class="font-heading mt-1 truncate text-base font-medium transition-colors group-hover:text-primary">
        {{ lastArticle.title }}
      </div>
    </RouterLink>
    <RouterLink
      v-if="nextArticle.id"
      :to="`/article/${nextArticle.id}`"
      class="group min-w-0 sm:text-right"
      :class="{ 'sm:col-start-2': !lastArticle.id }"
    >
      <div class="flex items-center text-xs color-muted sm:justify-end">
        下一篇<span class="i-mdi:arrow-right ml-1" aria-hidden="true" />
      </div>
      <div class="font-heading mt-1 truncate text-base font-medium transition-colors group-hover:text-primary">
        {{ nextArticle.title }}
      </div>
    </RouterLink>
  </nav>
</template>
