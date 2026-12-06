<script setup>
function handleLinkClick() {
  window.open('https://github.com/szluyu99/gin-vue-blog', '_blank', 'noopener,noreferrer')
}
</script>

<template>
  <button type="button" class="header-btn" aria-label="项目仓库" title="项目仓库" @click="handleLinkClick">
    <span class="i-mdi:github" />
  </button>
</template>
