<script setup>
import { NAlert, NButton, NEmpty, NForm, NFormItem, NImage, NInput } from 'naive-ui'
import { onMounted, ref } from 'vue'

import api from '@/api'
import UploadOne from '@/components//UploadOne.vue'
import CommonPage from '@/components/common/CommonPage.vue'

import CrudModal from '@/components/crud/CrudModal.vue'
import { useCRUD } from '@/composables'
import { convertImgUrl } from '@/utils'
import { latestOnly } from '@/utils/latest'
import { FIELD_LIMITS } from '@/utils/limits'

// 组件名必须和菜单名一致, 后台菜单的「缓存」(KeepAlive) 才会生效
defineOptions({ name: '页面管理' })

const {
  modalVisible,
  modalTitle,
  modalLoading,
  handleAdd,
  handleDelete,
  handleEdit,
  handleSave,
  modalForm,
  modalFormRef,
} = useCRUD({
  name: '页面',
  initForm: {},
  doCreate: api.saveOrUpdatePage,
  doDelete: api.deletePage,
  doUpdate: api.saveOrUpdatePage,
  refresh: fetchData,
})

const pageList = ref([])
// 首屏拉取期间不显示空状态, 否则会闪一下「还没有页面」
const loading = ref(true)
// 拉取失败和「确实没有页面」要分开, 不然会误导管理员去重建一遍
const loadError = ref(false)
const reloadFlag = ref(false)
const uploadOneRef = ref(null) // 图片上传 ref 对象
// 保存后的刷新、首屏加载、失败重试可能同时在途, 慢回来的旧列表不能盖掉新列表
const latest = latestOnly()

onMounted(async () => {
  fetchData()
})

async function fetchData() {
  // 裸 await 会在接口失败时产生未捕获的 rejection; data 为空时也不能让 pageList 变成 undefined
  const isLatest = latest()
  loading.value = true
  // loadError 留到成功再清: 重试时先清掉会让错误条消失、页面只剩一块空白,
  // 看起来像页面真的没了
  try {
    const resp = await api.getPages()
    if (!isLatest()) {
      return
    }
    loadError.value = false
    pageList.value = resp.data ?? []
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    console.error(err)
    loadError.value = true
  }
  finally {
    if (isLatest()) {
      loading.value = false
    }
  }
}

// 根据输入的链接刷新预览图片
function refreshImg(img) {
  // 弹窗未打开时 UploadOne 还没挂载, 直接取 .previewImg 会抛异常
  if (!uploadOneRef.value) {
    return
  }
  reloadFlag.value = true
  uploadOneRef.value.previewImg = img
  setTimeout(() => reloadFlag.value = false, 600)
}
</script>

<template>
  <CommonPage title="页面管理">
    <template #action>
      <NButton type="primary" @click="handleAdd">
        <template #icon>
          <i class="i-material-symbols:add" />
        </template>
        新建页面
      </NButton>
    </template>
    <NAlert v-if="loadError" type="error" class="mb-4" title="页面列表没加载出来">
      <div class="flex items-center justify-between gap-4">
        <span>请检查网络或服务状态后重试，别急着重建成一样的页面。</span>
        <NButton size="small" :loading="loading" :disabled="loading" @click="fetchData">
          {{ loading ? '加载中' : '重新加载' }}
        </NButton>
      </div>
    </NAlert>
    <!-- 原来是 flex + justify-between, 末尾还要垫三个空 div 才对得齐;
         换成 grid, 列数按容器宽度自适应, 卡片数变化也不会跳 -->
    <div class="grid gap-4" style="grid-template-columns: repeat(auto-fill, minmax(300px, 1fr))">
      <div
        v-for="page of pageList" :key="page.id"
        class="relative my-2 cursor-pointer text-center"
      >
        <div class="absolute right-2 top-1 flex gap-1">
          <!-- 直接放两个按钮, 比藏在下拉里的「···」显眼 -->
          <button
            class="h-7 w-7 flex cursor-pointer items-center justify-center rounded-full bg-black/50 text-white transition-300 hover:bg-blue"
            title="编辑"
            @click="handleEdit(page)"
          >
            <i class="i-mingcute:edit-2-line text-base" />
          </button>
          <button
            class="h-7 w-7 flex cursor-pointer items-center justify-center rounded-full bg-black/50 text-white transition-300 hover:bg-red"
            title="删除"
            @click="handleDelete([page.id])"
          >
            <i class="i-mingcute:delete-back-line text-base" />
          </button>
        </div>
        <NImage
          :src="convertImgUrl(page.cover)"
          height="170" width="300"
          :img-props="{ style: { 'border-radius': '5px' } }"
        />
        <p class="text-base">
          {{ page.name }}
        </p>
      </div>
    </div>

    <NEmpty v-if="!loading && !loadError && !pageList.length" class="py-16" description="还没有页面, 点右上角新建" />

    <CrudModal
      v-model:visible="modalVisible"
      width="550px"
      :title="modalTitle"
      :loading="modalLoading"
      @save="handleSave"
    >
      <NForm
        ref="modalFormRef"
        label-placement="left"
        label-align="left"
        :label-width="80"
        :model="modalForm"
      >
        <NFormItem
          label="页面名称"
          path="name"
          :rule="{ required: true, message: '请输入页面名称', trigger: ['input', 'blur'] }"
        >
          <NInput v-model:value="modalForm.name" :maxlength="FIELD_LIMITS.pageName" placeholder="页面名称" />
        </NFormItem>
        <NFormItem
          label="页面标签"
          path="label"
          :rule="{ required: true, message: '请输入页面标签', trigger: ['input', 'blur'] }"
        >
          <NInput v-model:value="modalForm.label" :maxlength="FIELD_LIMITS.pageLabel" placeholder="页面标签" />
        </NFormItem>
        <NFormItem
          label="页面封面"
          path="cover"
          :rule="{ required: true, message: '请上传封面图片', trigger: ['input', 'blur'] }"
        >
          <div class="w-full flex items-center justify-between">
            <UploadOne
              ref="uploadOneRef"
              v-model:preview="modalForm.cover"
              :width="300"
              alt="页面封面"
              @finish="val => (modalForm.cover = val)"
            />

            <span
              class="i-uiw:reload h-5 w-5 cursor-pointer"
              :class="reloadFlag ? 'animate-spin' : ''"
              @click="refreshImg(modalForm.cover)"
            />
          </div>
        </NFormItem>
        <NFormItem
          label="封面链接"
          path="cover"
          :rule="{ required: true, message: '请输入封面链接', trigger: ['input', 'blur'] }"
        >
          <NInput
            v-model:value="modalForm.cover"
            type="textarea"
            :maxlength="FIELD_LIMITS.pageCover"
            placeholder="图片上传成功自动生成，或者直接复制外链"
          />
        </NFormItem>
      </NForm>
    </CrudModal>
  </CommonPage>
</template>
