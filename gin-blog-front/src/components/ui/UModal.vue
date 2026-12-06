<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { focusFirstWithin, trapTabKey } from '@/utils/focus-trap'

const props = defineProps({
  modelValue: {
    type: Boolean,
    required: true,
  },
  dismissible: {
    type: Boolean,
    default: true,
  },
  dismissButton: {
    type: Boolean,
    default: true,
  },
  padded: {
    type: Boolean,
    default: true,
  },
  width: {
    type: Number,
    default: 500,
  },
  zIndex: {
    type: Number,
    default: 40,
  },
})

const emit = defineEmits(['update:modelValue', 'close'])

const isOpen = computed({
  get: () => props.modelValue,
  set: val => emit('update:modelValue', val),
})

const dialogRef = ref(null)

// 打开前的滚动位置相关状态与焦点, 关闭时还原
let bodyOverflowBeforeOpen = null
let focusBeforeOpen = null

function lockScroll() {
  if (bodyOverflowBeforeOpen === null) {
    bodyOverflowBeforeOpen = document.body.style.overflow
  }
  document.body.style.overflow = 'hidden'
}

function unlockScroll() {
  if (bodyOverflowBeforeOpen !== null) {
    document.body.style.overflow = bodyOverflowBeforeOpen
    bodyOverflowBeforeOpen = null
  }
}

watch(
  () => props.modelValue,
  async (val) => {
    if (val) {
      lockScroll()
      focusBeforeOpen = document.activeElement
      await nextTick()
      // 打开后把焦点放进弹窗: 输入框优先(登录/搜索直接能打字),
      // 没有输入框就落到第一个可聚焦元素, 别让焦点留在背后的页面上
      if (document.activeElement === focusBeforeOpen || !dialogRef.value?.contains(document.activeElement)) {
        // 输入框优先(登录/搜索直接能打字), 没有输入框再走通用逻辑
        const input = dialogRef.value?.querySelector(
          'input:not([disabled]), textarea:not([disabled]), select:not([disabled])',
        )
        if (input) {
          input.focus()
        }
        else {
          focusFirstWithin(dialogRef.value)
        }
      }
    }
    else {
      unlockScroll()
      focusBeforeOpen?.focus?.()
      focusBeforeOpen = null
    }
  },
  // 全局弹窗是第一次打开时才挂载的, 挂上时 modelValue 已经是 true, 也要锁滚动、移焦点
  { immediate: true },
)

function close() {
  if (props.dismissible)
    isOpen.value = false
  emit('close')
}

// Esc 关闭可关闭的弹窗; Tab 在弹窗内循环
function onKeydown(e) {
  if (!props.modelValue) {
    return
  }
  if (e.key === 'Escape' && props.dismissible) {
    close()
  }
  else if (e.key === 'Tab') {
    trapTabKey(e, dialogRef.value)
  }
}

onMounted(() => document.addEventListener('keydown', onKeydown))

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  unlockScroll()
})
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 overflow-y-auto transition-all ease-in"
      :class="[
        isOpen ? 'visible' : 'invisible duration-100 ease-in',
      ]"
      :aria-hidden="isOpen ? undefined : 'true'"
      :style="{ 'z-index': zIndex }"
    >
      <!-- overlay -->
      <div
        class="fixed inset-0 bg-black transition-opacity"
        :class="[
          isOpen ? 'opacity-50 duration-75 ease-out' : 'opacity-0 duration-75 ease-in',
        ]"
        @click.self="close"
      />
      <!-- dialog: 点击外围空白也能关闭(以前只有 overlay 自己响应, 中间那层挡住了) -->
      <div class="min-h-full flex items-center justify-center p-3" @click.self="close">
        <div
          ref="dialogRef"
          v-bind="$attrs"
          role="dialog"
          :aria-modal="isOpen ? 'true' : undefined"
          class="relative inline-block w-full overflow-hidden border border-line rounded-2xl bg-surface shadow-2xl transition-all"
          :class="[
            padded ? 'p-4 lg:py-5 lg:px-7' : 'p-1',
            isOpen
              ? 'translate-y-0 opacity-100 duration-300 sm:scale-100'
              : 'translate-y-4 opacity-0 duration-300 sm:translate-y-0 sm:scale-95',
          ]"
          :style="{
            width: `${width}px`,
          }"
        >
          <button
            v-if="dismissButton"
            class="absolute right-5 top-5 h-6 w-6 rounded-full bg-surface-soft p-1 text-main hover:bg-line focus:outline-none focus:ring-2 focus:ring-primary/60"
            aria-label="关闭"
            @click="close"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          <slot />
        </div>
      </div>
    </div>
  </Teleport>
</template>
