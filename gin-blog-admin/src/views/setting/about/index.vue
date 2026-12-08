<script setup>
import { MdEditor } from 'md-editor-v3'
import { NAlert, NButton } from 'naive-ui'

import { computed, onMounted, ref } from 'vue'
import api from '@/api'

import CommonPage from '@/components/common/CommonPage.vue'
import { useUnsavedGuard } from '@/composables/useUnsavedGuard'
import { useThemeStore } from '@/store'
import { uploadEditorImages } from '@/utils/editor-upload'
import 'md-editor-v3/lib/style.css'

defineOptions({ name: '关于我' })

const themeStore = useThemeStore()
const aboutContent = ref('')
const btnLoading = ref(false)
// 最近一次加载 / 保存的内容; null 表示还没加载完, 不算有改动
const savedContent = ref(null)
const isDirty = computed(() => savedContent.value !== null && aboutContent.value !== savedContent.value)
const { confirmLeave } = useUnsavedGuard(isDirty)
defineExpose({ confirmLeave })

// 内容没拉下来时不能显示空编辑器: 点保存会把线上的「关于我」清空
const loadError = ref(false)
// 请求在途时编辑器是空的, 这期间不给编辑和保存, 免得先把线上内容清掉
const loadingAbout = ref(true)

async function loadAbout() {
  loadError.value = false
  loadingAbout.value = true
  // 裸 await 会在接口失败时留下未捕获的 rejection
  try {
    const resp = await api.getAbout()
    aboutContent.value = resp.data ?? ''
    savedContent.value = aboutContent.value
  }
  catch (err) {
    console.error(err)
    loadError.value = true
  }
  finally {
    loadingAbout.value = false
  }
}

onMounted(loadAbout)

async function handleSave() {
  // 保存按钮在途时再点一次会发第二个请求, 慢网络下还会弹两次「更新成功」
  if (btnLoading.value || loadingAbout.value) {
    return
  }
  try {
    btnLoading.value = true
    const content = aboutContent.value
    await api.updateAbout({ content })
    savedContent.value = content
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
    <NAlert v-if="loadError" type="error" class="mb-4" title="关于我的内容没加载出来">
      <div class="flex items-center justify-between gap-4">
        <span>现在编辑器是空的，先别保存，否则会把线上内容清掉。请重试。</span>
        <NButton size="small" @click="loadAbout">
          重新加载
        </NButton>
      </div>
    </NAlert>
    <div v-else-if="loadingAbout" class="text-muted py-16 text-center" role="status">
      关于我的内容加载中…
    </div>
    <template v-else>
      <div class="mb-4 flex items-center justify-between">
        <div class="mx-1 text-2xl font-bold">
          关于我
        </div>
        <NButton type="primary" :loading="btnLoading" :disabled="btnLoading" @click="handleSave">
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
    </template>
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
