<script setup>
import { useThemeStore } from '@/store'

const themeStore = useThemeStore()
const title = import.meta.env.VITE_TITLE
</script>

<template>
  <RouterLink class="h-[60px] flex items-center justify-center px-3" to="/">
    <div class="bg-brand h-[36px] w-[36px] flex flex-shrink-0 items-center justify-center rounded-xl shadow-md">
      <img src="/image/logo.svg" alt="logo" class="h-[26px] w-[26px] brightness-0 invert">
    </div>
    <h2
      v-show="!themeStore.collapsed"
      class="ml-2.5 max-w-[150px] flex-shrink-0 truncate text-base font-bold tracking-wide lt-md:hidden"
    >
      {{ title }}
    </h2>
  </RouterLink>
</template>
