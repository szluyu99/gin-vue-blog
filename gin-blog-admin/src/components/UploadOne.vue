<script setup>
import { NIcon, NText, NUpload, NUploadDragger } from 'naive-ui'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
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
  // 预览图的替代文字: 同一个组件用在头像 / 封面 / 图标上, 不能都叫「文章封面」
  alt: {
    type: String,
    default: '上传的图片',
  },
})

const emit = defineEmits(['update:preview'])

const previewImg = ref(props.preview)
// 上传在途: NUpload 只在 2xx 触发 finish, 非 2xx / 超时 / 网络错误走 error;
// 两种情况都要复位并提示, 在途时禁用再次选择
const uploading = ref(false)
// 组件卸载后 XHR 仍会触发 finish / error: 弹窗已经关掉、或已经打开另一条记录,
// 晚到的上传结果不能再 emit 给调用方当前的表单 (否则 B 的封面会变成 A 刚传的图)
let alive = true
onBeforeUnmount(() => {
  alive = false
})

watch(() => props.preview, val => previewImg.value = val)

// 上传图片
function handleImgUpload({ event }) {
  if (!alive) {
    return
  }
  uploading.value = false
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

// NUpload 对非 2xx / 网络错误只触发 error, 不触发 finish;
// 原来没绑这个事件, 超时和 413 都完全没有提示
function handleImgUploadError({ event }) {
  if (!alive) {
    return
  }
  uploading.value = false
  const res = parseJson(event?.target?.response)
  $message?.error(uploadErrorText(event?.target?.status, res))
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

defineExpose({ previewImg, uploading })
</script>

<template>
  <div>
    <NUpload
      :action="apiUrl('/upload')"
      accept="image/jpeg,image/png,image/gif,image/webp,image/bmp"
      :show-file-list="false"
      :disabled="uploading"
      @before-upload="beforeUpload"
      @start="uploading = true"
      @finish="handleImgUpload"
      @error="handleImgUploadError"
    >
      <template v-if="previewImg">
        <img
          border-color="#d9d9d9"
          class="cursor-pointer border-2 rounded-lg border-dashed hover:border-color-lightblue"
          :style="{ width: `${props.width}px` }"
          :src="imgUrl"
          :alt="alt"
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
