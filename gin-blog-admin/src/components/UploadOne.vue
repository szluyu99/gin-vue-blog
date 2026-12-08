<script setup>
import { NIcon, NText, NUpload, NUploadDragger } from 'naive-ui'
import { computed, ref, watch } from 'vue'
import { apiUrl, convertImgUrl, parseJson } from '@/utils'
import { IMAGE_TOO_LARGE_TEXT, imageTooLarge, uploadErrorText } from '@/utils/upload-limit'

const props = defineProps({
  preview: {
    type: String,
    default: '',
  },
  width: {
    type: Number,
    default: 120,
  },
})

const emit = defineEmits(['update:preview'])

const previewImg = ref(props.preview)

watch(() => props.preview, val => previewImg.value = val)

// 上传图片
function handleImgUpload({ event }) {
  // 网关拦截或鉴权失败时响应不是 JSON, 不能直接 JSON.parse
  const res = parseJson(event?.target?.response)
  const errText = uploadErrorText(event?.target?.status, res)
  if (errText) {
    $message?.error(errText)
    return
  }
  previewImg.value = res.data
  emit('update:preview', previewImg.value)
}

// 选完图先看大小, 超过上限不发请求
function beforeUpload({ file }) {
  if (imageTooLarge(file?.file)) {
    $message?.error(IMAGE_TOO_LARGE_TEXT)
    return false
  }
  return true
}

// 判断是本地上传的图片或网络资源
// 开发环境可以使用本地文件上传, 生产环境建议使用云存储
const imgUrl = computed(() => convertImgUrl(previewImg.value))

defineExpose({ previewImg })
</script>

<template>
  <div>
    <NUpload
      :action="apiUrl('/upload')"
      accept="image/jpeg,image/png,image/gif,image/webp,image/bmp"
      :show-file-list="false"
      @before-upload="beforeUpload"
      @finish="handleImgUpload"
    >
      <template v-if="previewImg">
        <img
          border-color="#d9d9d9"
          class="cursor-pointer border-2 rounded-lg border-dashed hover:border-color-lightblue"
          :style="{ width: `${props.width}px` }"
          :src="imgUrl"
          alt="文章封面"
        >
      </template>
      <template v-else>
        <NUploadDragger>
          <div class="mb-3">
            <NIcon size="50" :depth="3">
              <span class="i-mdi:upload" />
            </NIcon>
          </div>
          <NText>
            点击或者拖动文件到该区域来上传
          </NText>
        </NUploadDragger>
      </template>
    </NUpload>
  </div>
</template>
