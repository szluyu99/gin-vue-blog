<script setup>
import { computed, ref, watch } from 'vue'
import { apiUrl, convertImgUrl } from '@/utils'
import { IMAGE_TOO_LARGE_TEXT, imageTooLarge, uploadErrorText } from '@/utils/upload-limit'

const props = defineProps({
  preview: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['update:preview'])
const previewImg = ref(props.preview) // 图片预览

// getUserInfo 是在 onMounted 里异步拿的, 父组件的 preview 会晚于本组件创建才有值,
// 不 watch 的话这里永远停在默认头像
watch(() => props.preview, val => previewImg.value = val)

// 判断是本地上传的图片或网络资源
// 开发环境可以使用本地文件上传, 生产环境建议使用云存储
const imgUrl = computed(() => convertImgUrl(previewImg.value))

const fileRef = ref(null)
const dragging = ref(false)
// 上传在途: 弱网下再选一张会并发上传, 先发后到的那张反而覆盖预览;
// 在途时直接忽略新的选择/拖入
const uploading = ref(false)
const ACCEPT = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp']

async function uploadFile(file) {
  if (!file || uploading.value) {
    return
  }
  if (!ACCEPT.includes(file.type)) {
    window.$message?.error('只支持 JPG / PNG / GIF / WebP / BMP 图片')
    return
  }
  if (imageTooLarge(file)) {
    window.$message?.error(IMAGE_TOO_LARGE_TEXT)
    return
  }

  const formData = new FormData()
  formData.append('file', file)
  uploading.value = true
  try {
    // 同源 fetch 默认带上 cookie, 凭据不用再手动塞请求头
    const response = await fetch(apiUrl('/front/upload'), {
      method: 'POST',
      body: formData,
    })

    // 413 等网关错误回来的是 HTML, 不能直接 .json()
    const responseJSON = await response.json().catch(() => null)
    const errText = uploadErrorText(response.status, responseJSON)
    if (errText) {
      window.$message?.error(errText)
      return
    }

    previewImg.value = responseJSON.data
    emit('update:preview', previewImg.value)
  }
  catch (err) {
    console.error(err)
    window.$message?.error('文件上传失败')
  }
  finally {
    uploading.value = false
    // 清空选择, 同一个文件改完再选一次也能触发 change
    if (fileRef.value) {
      fileRef.value.value = ''
    }
  }
}

function handleFileChange() {
  uploadFile(fileRef.value?.files?.[0])
}

function handleDrop(e) {
  dragging.value = false
  uploadFile(e.dataTransfer?.files?.[0])
}
</script>

<template>
  <div class="flex items-center justify-center bg-surface-soft font-sans">
    <label
      for="dropzone-file"
      class="mx-auto max-w-[300px] w-full cursor-pointer items-center border-2 border-primary/50 rounded-xl bg-surface p-2 text-center focus-within:ring-2 focus-within:ring-primary"
      :class="[
        dragging ? 'border-solid bg-primary/8' : 'border-dashed',
        uploading ? 'pointer-events-none opacity-60' : '',
      ]"
      :aria-busy="uploading"
      @dragenter.prevent="dragging = true"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="handleDrop"
    >
      <template v-if="previewImg">
        <div class="group relative">
          <img class="h-[160px] w-[160px] object-cover" :src="imgUrl" alt="用户头像">
          <div class="absolute bottom-0 left-0 right-0 top-0 f-c-c cursor-pointer">
            <!-- 只是盖在预览图上的提示图标, 点击由外层 label 处理:
                 写成 button 会被读屏当成一个没有名字的按钮 -->
            <span class="i-mdi:upload pointer-events-none inline-block text-[50px] text-white opacity-35 duration-200 group-hover:opacity-80" aria-hidden="true" />
          </div>
        </div>
      </template>
      <template v-else>
        <div class="f-c-c lg:h-[160px] lg:w-[160px]">
          <div class="flex flex-col items-center">
            <span class="i-mdi:upload text-[58px] text-primary" />
            <span class="text-primary/80"> 点击或拖拽图片到这里</span>
          </div>
        </div>
      </template>
      <input
        id="dropzone-file"
        ref="fileRef"
        type="file"
        :disabled="uploading"
        class="sr-only"
        accept="image/jpeg,image/png,image/gif,image/webp,image/bmp"
        @change="handleFileChange"
      >
      <p v-if="uploading" class="mt-2 text-sm color-muted">
        上传中…
      </p>
    </label>
  </div>
</template>
