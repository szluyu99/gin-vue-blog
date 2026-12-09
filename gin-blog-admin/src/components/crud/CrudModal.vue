<script setup>
import { NButton, NModal } from 'naive-ui'
import { computed } from 'vue'

const props = defineProps({
  visible: { type: Boolean, required: true },
  width: { type: String, default: '600px' },
  title: { type: String, default: '' },
  showFooter: { type: Boolean, default: true },
  loading: { type: Boolean, default: false },
  cancelText: { type: String, default: '取消' },
  okText: { type: String, default: '确定' },
})

const emit = defineEmits(['update:visible', 'save'])

const show = computed({
  get: () => props.visible,
  // 保存请求在途时不允许关闭: 点取消、点遮罩、按 Esc、右上角 X 都会走到这里。
  // 以前弹窗能关掉但请求照常提交, 成功回调还会把随后打开的新弹窗一起关掉
  set: (v) => {
    if (!v && props.loading) {
      return
    }
    emit('update:visible', v)
  },
})
</script>

<template>
  <NModal
    v-model:show="show"
    :style="{ width }"
    preset="card"
    :title="title"
    :aria-label="title || undefined"
    size="huge"
    :bordered="false"
    :closable="!loading"
    :mask-closable="!loading"
    :close-on-esc="!loading"
  >
    <slot />
    <template v-if="showFooter" #footer>
      <footer class="flex justify-end space-x-5">
        <slot name="footer">
          <NButton @click="show = false">
            {{ cancelText }}
          </NButton>
          <NButton :loading="loading" type="primary" @click="emit('save')">
            {{ okText }}
          </NButton>
        </slot>
      </footer>
    </template>
  </NModal>
</template>
