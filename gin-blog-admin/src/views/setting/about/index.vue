<script setup>
import { MdEditor } from 'md-editor-v3'
import { NButton } from 'naive-ui'

import { onMounted, ref } from 'vue'
import api from '@/api'

import CommonPage from '@/components/common/CommonPage.vue'
import { useThemeStore } from '@/store'
import { uploadEditorImages } from '@/utils/editor-upload'
import 'md-editor-v3/lib/style.css'

defineOptions({ name: '关于我' })

const themeStore = useThemeStore()
const aboutContent = ref('')
const btnLoading = ref(false)

onMounted(async () => {
  // 裸 await 会在接口失败时留下未捕获的 rejection
  try {
    const resp = await api.getAbout()
    aboutContent.value = resp.data ?? ''
  }
  catch (err) {
    console.error(err)
  }
})

async function handleSave() {
  try {
    btnLoading.value = true
    await api.updateAbout({ content: aboutContent.value })
    window.$message.success('更新成功')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    btnLoading.value = false
  }
}
</script>

<template>
  <CommonPage :show-header="false">
    <div class="mb-4 flex items-center justify-between">
      <div class="mx-1 text-2xl font-bold">
        关于我
      </div>
      <NButton type="primary" :loading="btnLoading" @click="handleSave">
        <template #icon>
          <span v-if="!btnLoading" class="i-line-md:confirm-circle" />
        </template>
        保存
      </NButton>
    </div>
    <!-- 选图 / 粘贴图片直接上传, 和写文章页同一套 -->
    <MdEditor
      v-model="aboutContent"
      :on-upload-img="uploadEditorImages" :theme="themeStore.darkMode ? 'dark' : 'light'"
      style="height: calc(100vh - 245px)"
    />
  </CommonPage>
</template>

<style lang="scss">
.md-preview {
  ul,
  ol {
    list-style: revert;
  }
}
</style>
