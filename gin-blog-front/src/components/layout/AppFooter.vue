<script setup>
import { storeToRefs } from 'pinia'
import { useAppStore } from '@/store'

const { blogInfo } = storeToRefs(useAppStore())
</script>

<template>
  <footer class="f-c-c">
    <div class="footer-wrap w-full px-5 py-10 text-center text-sm text-white/90 leading-8">
      <p> &copy;{{ 2022 }} - {{ new Date().getFullYear() }} By 阵、雨</p>
      <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
        {{ blogInfo.blog_config?.website_record }}
      </a>
    </div>
  </footer>
</template>

<style scoped>
.footer-wrap {
  /* 渐变跟着主题风格走; 纸墨风格是纯色, 动画对纯色没有效果, 不影响 */
  background: var(--c-footer-bg);
  background-size: 300% 300%;
  animation: Gradient 14s ease infinite;
}

@keyframes Gradient {
  0% {
    background-position: 0 50%;
  }
  50% {
    background-position: 100% 50%;
  }
  100% {
    background-position: 0 50%;
  }
}
</style>
