<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { mountLive2D } from '@/utils/live2d'

/*
Live2D 皮肤: 和自绘皮肤一样只认 mood, 映射到模型的动作组。
- happy → TapBody(官方示例模型都有这个组, 没有就什么都不做)
- idle / sleepy → Idle
加载失败时抛 error 事件, DeskPet 会退回自绘看板娘。
*/
const props = defineProps({
  mood: { type: String, default: 'idle' },
  modelUrl: { type: String, default: '' },
  width: { type: Number, default: 160 },
  height: { type: Number, default: 220 },
})
const emit = defineEmits(['error'])

const MOTION = { happy: 'TapBody', idle: 'Idle', sleepy: 'Idle' }

const canvas = ref(null)
const ready = ref(false)
let ctrl = null
let unmounted = false

onMounted(async () => {
  if (!props.modelUrl) {
    emit('error', new Error('没有配置 Live2D 模型地址'))
    return
  }
  try {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const c = await mountLive2D(canvas.value, props.modelUrl, { width: props.width, height: props.height, still })
    // 加载期间组件已经卸载(比如访客点了隐藏), 直接销毁
    if (unmounted) {
      c.destroy()
      return
    }
    ctrl = c
    ready.value = true
  }
  catch (err) {
    console.warn('[desk-pet] Live2D 加载失败, 退回自绘形象', err)
    // 加载期间已经切换到别的形象(组件被卸载): 这次失败不属于当前皮肤,
    // 再 emit 会让 DeskPet 把刚换上的正常皮肤记成加载失败
    if (!unmounted) {
      emit('error', err)
    }
  }
})

watch(() => props.mood, (mood) => {
  ctrl?.play(MOTION[mood] ?? 'Idle')
})

// 后台改了大小, 配置晚到 / 访客换档都走这里: 画布已经变了, 渲染器要跟上
watch(() => [props.width, props.height], ([w, h]) => {
  ctrl?.resize(w, h)
})

onBeforeUnmount(() => {
  unmounted = true
  ctrl?.destroy()
  ctrl = null
})

defineExpose({ ready })
</script>

<template>
  <canvas
    ref="canvas"
    class="pet-live2d block"
    :data-mood="mood"
    :style="{ width: `${width}px`, height: `${height}px`, opacity: ready ? 1 : 0 }"
    aria-hidden="true"
  />
</template>

<style scoped>
.pet-live2d {
  transition: opacity 0.4s ease;
}

@media (prefers-reduced-motion: reduce) {
  .pet-live2d {
    transition: none;
  }
}
</style>
