<script setup>
import { NButton, NDrawer, NDrawerContent, NPopconfirm, NTabPane, NTabs } from 'naive-ui'

import { formatDate } from '@/utils'

defineProps({
  show: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  error: { type: Boolean, default: false },
  revisions: { type: Array, default: () => [] },
  selected: { type: Object, default: null },
  view: { type: String, default: 'content' },
  diff: { type: Array, default: () => [] },
  restoring: { type: Boolean, default: false },
})

const emit = defineEmits(['update:show', 'update:view', 'select', 'restore', 'retry'])

function diffSign(type) {
  return type === 'add' ? '+' : type === 'del' ? '-' : ' '
}

function diffClass(type) {
  if (type === 'add') {
    return 'bg-green-50 dark:bg-green-900/20'
  }
  if (type === 'del') {
    return 'bg-red-50 dark:bg-red-900/20'
  }
  return ''
}
</script>

<template>
  <NDrawer :show="show" :width="480" @update:show="value => emit('update:show', value)">
    <NDrawerContent title="历史版本" closable>
      <div v-if="loading" class="py-6 text-center text-gray-500">
        加载中...
      </div>
      <div v-else-if="error" class="py-6 text-center text-gray-500">
        历史版本加载失败
        <div class="mt-3">
          <NButton size="small" @click="emit('retry')">
            重新加载
          </NButton>
        </div>
      </div>
      <div v-else-if="!revisions.length" class="py-6 text-center text-gray-500">
        还没有历史版本，保存一次后就会出现
      </div>
      <div v-else class="h-full flex flex-col gap-3">
        <div class="flex-1 overflow-auto space-y-1">
          <button
            v-for="item in revisions"
            :key="item.id"
            type="button"
            class="w-full flex items-center justify-between gap-3 border-0 rounded bg-transparent px-3 py-2 text-left hover:bg-gray-100 dark:hover:bg-gray-700"
            :class="selected?.id === item.id ? 'bg-gray-100 dark:bg-gray-700' : ''"
            @click="emit('select', item)"
          >
            <span class="truncate">{{ item.title }}</span>
            <span class="shrink-0 text-xs text-gray-500">{{ formatDate(item.created_at, 'YYYY-MM-DD HH:mm') }}</span>
          </button>
        </div>
        <div v-if="selected" class="border-t border-gray-200 pt-3 dark:border-gray-700">
          <NTabs :value="view" type="segment" size="small" @update:value="value => emit('update:view', value)">
            <NTabPane name="content" tab="版本内容">
              <pre class="mb-3 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-gray-50 p-3 text-sm dark:bg-gray-800">{{ selected.content }}</pre>
            </NTabPane>
            <NTabPane name="diff" tab="与当前对比">
              <p class="mb-2 text-xs text-gray-500">
                绿色 + 是当前新增的，红色 - 是该版本里被删掉的
              </p>
              <div class="mb-3 max-h-60 overflow-auto rounded bg-gray-50 py-2 text-sm font-mono dark:bg-gray-800">
                <div v-if="!diff.length" class="px-3 text-gray-500">
                  内容与当前一致
                </div>
                <div
                  v-for="(line, index) in diff"
                  :key="index"
                  class="flex gap-2 px-3 leading-6"
                  :class="diffClass(line.type)"
                >
                  <span class="w-3 shrink-0 select-none text-center">{{ diffSign(line.type) }}</span>
                  <span class="whitespace-pre-wrap break-all">{{ line.text || ' ' }}</span>
                </div>
              </div>
            </NTabPane>
          </NTabs>
          <NPopconfirm @positive-click="emit('restore')">
            <template #trigger>
              <NButton type="warning" :loading="restoring">
                回滚到此版本
              </NButton>
            </template>
            回滚会用该版本覆盖编辑器内容；未保存的修改会丢失，已保存的内容仍留在历史里。确定吗？
          </NPopconfirm>
        </div>
      </div>
    </NDrawerContent>
  </NDrawer>
</template>
