<script setup>
import { computed } from 'vue'

// 受控组件: 当前页数由父组件持有
// 以前 current 和 show 都是组件内部状态, 父组件只能通过 v-for 的模板 ref 数组
// 按下标调 setShow / 读 current, 而 Vue 不保证 ref 数组顺序与源数组一致
const { pageTotal = 0, current = 1 } = defineProps({
  pageTotal: Number, // 总页数
  current: Number, // 当前页数
})

const emit = defineEmits(['changeCurrent'])

/*
页码窗口: 页数少时全部显示; 页数多时只留首页、末页和当前页附近,
中间用省略号跳过。以前超过 5 页就只剩上一页/下一页, 回复一多只能一页页翻。
*/
const pages = computed(() => {
  if (pageTotal <= 7) {
    return Array.from({ length: pageTotal }, (_, i) => ({ key: i + 1, value: i + 1 }))
  }

  const keep = [...new Set([1, pageTotal, current - 1, current, current + 1])]
    .filter(i => i >= 1 && i <= pageTotal)
    .sort((a, b) => a - b)

  const result = []
  for (let i = 0; i < keep.length; i++) {
    if (i > 0 && keep[i] - keep[i - 1] > 1) {
      result.push({ gap: true, key: `gap-${keep[i - 1]}` })
    }
    result.push({ key: keep[i], value: keep[i] })
  }
  return result
})
</script>

<template>
  <div class="mb-2.5 mt-4 text-[12px]">
    <span class="mr-10"> 共 {{ pageTotal }} 页 </span>
    <!-- 上一页按钮: 第一页不显示 -->
    <button
      v-show="pageTotal > 1 && current !== 1"
      type="button"
      class="mr-2 cursor-pointer"
      aria-label="上一页"
      @click="emit('changeCurrent', current - 1)"
    >
      上一页
    </button>

    <template v-for="item of pages" :key="item.key">
      <span v-if="item.gap" class="mx-1 color-muted">…</span>
      <button
        v-else
        type="button"
        class="mx-1 cursor-pointer"
        :class="item.value === current ? 'color-#00a1d6 font-bold' : ''"
        :aria-current="item.value === current ? 'page' : undefined"
        @click="emit('changeCurrent', item.value)"
      >
        {{ item.value }}
      </button>
    </template>

    <!-- 下一页按钮: 最后一页不显示 -->
    <button
      v-show="pageTotal > 1 && current !== pageTotal"
      type="button"
      class="ml-2 cursor-pointer"
      aria-label="下一页"
      @click="emit('changeCurrent', current + 1)"
    >
      下一页
    </button>
  </div>
</template>
