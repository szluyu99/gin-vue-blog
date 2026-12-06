<script setup>
import BreadCrumb from './components/BreadCrumb.vue'
import FullScreen from './components/FullScreen.vue'
import GithubSite from './components/GithubSite.vue'
import MenuCollapse from './components/MenuCollapse.vue'
import ThemeMode from './components/ThemeMode.vue'
import UserAvatar from './components/UserAvatar.vue'
import Watermark from './components/Watermark.vue'
</script>

<template>
  <div class="flex items-center gap-2">
    <!-- 侧边栏折叠按钮 -->
    <MenuCollapse />
    <!-- 面包屑导航 -->
    <BreadCrumb class="hidden sm:block" />
  </div>
  <div class="ml-auto flex items-center gap-1">
    <!-- Github 网址图标 -->
    <GithubSite class="lt-sm:hidden" />
    <!-- 切换模式 -->
    <ThemeMode />
    <!-- 水印 -->
    <Watermark />
    <!-- 全屏按钮 -->
    <FullScreen class="lt-sm:hidden" />
    <!-- 用户头像 -->
    <UserAvatar />
  </div>
</template>
