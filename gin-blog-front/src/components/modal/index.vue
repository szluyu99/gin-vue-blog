<script setup>
import ForgotPasswordModal from '@/components/modal/ForgotPasswordModal.vue'
import LoginModal from '@/components/modal/LoginModal.vue'
import RegisterModal from '@/components/modal/RegisterModal.vue'
import SearchModal from '@/components/modal/SearchModal.vue'
</script>

<template>
  <!-- 搜索窗口 -->
  <SearchModal />
  <!-- 登录窗口 -->
  <LoginModal />
  <!-- 注册窗口 -->
  <RegisterModal />
  <!-- 找回密码窗口 -->
  <ForgotPasswordModal />
</template>
