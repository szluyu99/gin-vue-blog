import { useRoute, useRouter } from 'vue-router'

import api from '@/api'
import { useTagStore } from '@/store'

import { clearArticleDraft } from './useArticleDraft'

// 保存 / 发布: 草稿、发布弹窗、发布请求三条路径共用的在途保护、
// 快照基准与「关标签 / 换地址」逻辑都在这里
export function useArticleSave({
  formModel,
  formSnapshot,
  setSavedSnapshot,
  formRef,
  publishStatus,
  publishAt,
  modalVisible,
  btnLoading,
  loadingArticle,
}) {
  const route = useRoute()
  const router = useRouter()
  const tagStore = useTagStore()

  // 保存草稿: 不需要分类和标签, 也不校验发布表单
  async function handleDraft() {
    // 详情还没回来时 formModel 里没有 id, 保存会新建一篇重复草稿
    if (btnLoading.value || loadingArticle.value) {
      return
    }
    const title = formModel.value.title?.trim() ?? ''
    // 占位标题只放进本次请求, 不提前改表单: 请求失败时标题会莫名变成
    // 「无标题草稿」, 用户再点「发布文章」就按这个占位标题发布出去
    // 存草稿同时清掉定时时间: 已定时的文章改存草稿后不能到点又自己上线
    const payload = { ...formModel.value, status: 3, publish_at: null, title: title || '无标题草稿' }
    // 请求在途时还能继续编辑, 基准要在发请求前取: 成功后读实时表单会把
    // 没发出去的新内容也记成已保存。status=3 只进请求体不回写表单,
    // 基准按保存后界面上的样子算, 否则一存草稿就一直提示有改动
    const snapshot = formSnapshot({ ...formModel.value, title: payload.title })
    // 请求在途时用户可能已经离开编辑器: 记下发起时的地址, 晚到的响应不能再
    // 把他拽回编辑页, 也不能删掉他现在所在页面的标签
    const pathAtSave = route.path
    const wasNewArticle = !route.params.id

    btnLoading.value = true
    try {
      // 草稿状态只在请求体里覆盖, 不改表单: 之后再点「发布文章」仍然按公开/私密发
      const resp = await api.saveOrUpdateArticle(payload)
      $message.success('草稿已保存')

      // 保存成功后才把占位标题写回表单, 和库里保持一致。
      // 请求在途时用户输入的标题优先: 不能拿这次请求的占位标题覆盖掉,
      // 否则用户会以为保存的是刚输入的标题, 实际被改回「无标题草稿」
      if (!title && !formModel.value.title?.trim()) {
        formModel.value.title = '无标题草稿'
      }

      const savedId = resp.data?.id || formModel.value.id
      if (savedId) {
        formModel.value.id = savedId
      }
      setSavedSnapshot(snapshot)
      // 已经写进库里, 本地草稿不再需要; 新建那次的 new 键也要清掉
      clearArticleDraft()
      clearArticleDraft(savedId)
      // 新建的草稿要换成编辑地址, 否则下一次保存又会新建一篇。
      // 只在用户还停在这个编辑器时跳转/删旧标签
      if (wasNewArticle && savedId && route.path === pathAtSave) {
        await router.replace(`/article/write/${savedId}`)
        tagStore.removeTag(pathAtSave)
      }
    }
    catch (err) {
      console.error(err)
    }
    finally {
      btnLoading.value = false
    }
  }

  // 发布文章
  function handlePublish() {
    if (loadingArticle.value) {
      return
    }
    if (!formModel.value.title || !formModel.value.title?.trim()) {
      formModel.value.title = formModel.value.title?.trim()
      $message.info('请输入标题')
      return
    }
    // 发布必须有正文 (草稿可以留空): 先在前端拦下, 不用等后端返回校验错误
    if (!formModel.value.content || !formModel.value.content.trim()) {
      $message.info('请输入正文')
      return
    }
    // 草稿(3)打开发布弹窗时默认公开, 用户仍可改成私密 / 定时;
    // 已定时的文章打开时保持定时和原来的时间点
    publishStatus.value = [1, 2, 4].includes(formModel.value.status) ? formModel.value.status : 1
    publishAt.value = formModel.value.publish_at ? new Date(formModel.value.publish_at).getTime() : null
    modalVisible.value = true
  }

  // 保存
  async function handleSave() {
    if (loadingArticle.value) {
      return
    }
    // 表单校验是异步的: 连点「确定」/ 回车时两个回调都能进来, 会新建两篇重复文章。
    // 在 await 之前同步占位, 第二次直接忽略
    if (btnLoading.value) {
      return
    }
    const form = formRef.value
    if (!form) {
      return
    }
    btnLoading.value = true
    form.validate(async (err) => {
      if (err) {
        btnLoading.value = false
        return
      }
      // 发布形式只在确认发布时写回: 草稿的 status=3 不进表单, 改成用户选的公开 / 私密 / 定时
      formModel.value.status = publishStatus.value
      if (formModel.value.status === 4) {
        const when = publishAt.value ? new Date(publishAt.value) : null
        if (!when) {
          btnLoading.value = false
          $message.info('请选择定时发布时间')
          return
        }
        if (when.getTime() <= Date.now()) {
          btnLoading.value = false
          $message.info('定时发布时间必须晚于当前时间')
          return
        }
        formModel.value.publish_at = when.toISOString()
      }
      else {
        // 公开 / 私密不再携带时间, 否则后端会按旧的排期把它当成定时文章
        formModel.value.publish_at = null
      }
      // 请求在途时编辑框仍可输入, 基准取发出去的那一份
      const payload = { ...formModel.value }
      const snapshot = formSnapshot(payload)
      // 请求在途时用户可能已经离开编辑器 (后退 / 快捷键): 关标签要用发起时的
      // 地址, 读响应回来时的 route.path 会把用户当前页面的标签关掉并把人弹走
      const pathAtSave = route.path
      try {
        const resp = await api.saveOrUpdateArticle(payload)
        // 新文章也要记下 id: 否则关闭标签页失败留在编辑器里时, 再点发布会新建第二篇
        const savedId = resp.data?.id || formModel.value.id
        if (savedId) {
          formModel.value.id = savedId
        }
        modalVisible.value = false
        setSavedSnapshot(snapshot)
        clearArticleDraft()
        clearArticleDraft(savedId)
        $message.success('操作成功!')
        // 关闭当前标签, 并跳转回文章列表。已经离开编辑器时不再动标签栏
        if (route.path === pathAtSave) {
          tagStore.removeTag(pathAtSave)
        }
      }
      catch (err) {
        console.error(err)
      }
      finally {
        btnLoading.value = false
      }
    })
  }

  return { handleDraft, handlePublish, handleSave }
}
