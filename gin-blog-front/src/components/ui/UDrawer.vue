<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  modelValue: {
    type: Boolean,
    default: false,
  },
  placement: {
    type: String,
    default: 'left',
    validator: val => ['top', 'right', 'bottom', 'left'].includes(val),
  },
  duration: {
    type: String,
    default: '200',
  },
  width: {
    type: Number,
    default: 300,
  },
  height: {
    type: Number,
    default: 300,
  },
})

const emit = defineEmits(['update:modelValue', 'close'])

const panelRef = ref(null)

// 打开前的 overflow 与焦点, 关闭时还原。直接写 auto 会把页面其它地方设的值冲掉。
let bodyOverflowBeforeOpen = null
let focusBeforeOpen = null

watch(
  () => props.modelValue,
  async (val) => {
    if (val) {
      if (bodyOverflowBeforeOpen === null) {
        bodyOverflowBeforeOpen = document.body.style.overflow
      }
      document.body.style.overflow = 'hidden'

      focusBeforeOpen = document.activeElement
      await nextTick()
      if (!panelRef.value) {
        return
      }
      // 打开后把焦点移进抽屉: 否则焦点还留在背后的菜单按钮上,
      // 键盘用户 Tab 一下就直接走到抽屉后面的页面去了
      if (!panelRef.value.contains(document.activeElement)) {
        const target = panelRef.value.querySelector(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
        )
        ;(target || panelRef.value).focus()
      }
    }
    else {
      if (bodyOverflowBeforeOpen !== null) {
        document.body.style.overflow = bodyOverflowBeforeOpen
        bodyOverflowBeforeOpen = null
      }
      focusBeforeOpen?.focus?.()
      focusBeforeOpen = null
    }
  },
  // 初始就是打开状态时也要锁滚动
  { immediate: true },
)

function close() {
  emit('update:modelValue', false)
  emit('close')
}

// 抽屉关闭时只是移出屏幕, 仍然在 DOM 里: 不加处理的话 Tab 键和读屏还能走到它。
// 用 inert + aria-hidden 隐藏, 打开时再放开。
function onKeydown(e) {
  if (e.key === 'Escape' && props.modelValue) {
    close()
  }
}

onMounted(() => document.addEventListener('keydown', onKeydown))

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  if (bodyOverflowBeforeOpen !== null) {
    document.body.style.overflow = bodyOverflowBeforeOpen
    bodyOverflowBeforeOpen = null
  }
  if (props.modelValue) {
    focusBeforeOpen?.focus?.()
  }
  focusBeforeOpen = null
})

const styleObject = computed(() => {
  const style = {}
  if (props.placement === 'top' || props.placement === 'bottom') {
    style.width = '100%'
    style.height = `${props.height}px`
  } else if (props.placement === 'left' || props.placement === 'right') {
    style.width = `${props.width}px`
    style.height = '100%'
  }
  return style
})
</script>

<template>
  <Teleport to="body">
    <div v-if="modelValue" class="fixed inset-0 z-30" @click="close">
      <div class="absolute inset-0 bg-gray-500 opacity-75" />
    </div>
    <div
      ref="panelRef"
      v-bind="$attrs"
      role="dialog"
      tabindex="-1"
      :aria-modal="modelValue ? 'true' : undefined"
      :aria-hidden="modelValue ? undefined : 'true'"
      :inert="modelValue ? undefined : ''"
      class="fixed z-35 overflow-y-auto bg-surface transition-all duration-200"
      :class="[`duration-${duration}`, {
        '-left-full top-0': placement === 'left' && !modelValue,
        'left-0 top-0': placement === 'left' && modelValue,

        '-right-full top-0': placement === 'right' && !modelValue,
        'right-0 top-0': placement === 'right' && modelValue,

        '-top-full left-0': placement === 'top' && !modelValue,
        'top-0 left-0 ': placement === 'top' && modelValue,

        '-bottom-full left-0': placement === 'bottom' && !modelValue,
        'bottom-0 left-0': placement === 'bottom' && modelValue,
      }]"
      :style="styleObject"
    >
      <slot />
    </div>
  </Teleport>
</template>
