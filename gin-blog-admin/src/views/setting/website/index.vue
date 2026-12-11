<script setup>
import { NAlert, NButton, NDatePicker, NForm, NFormItem, NInput, NRadio, NRadioGroup, NSwitch, NTabPane, NTabs } from 'naive-ui'
import { computed, onMounted, ref } from 'vue'

import api from '@/api'
import UploadOne from '@/components//UploadOne.vue'

import CommonPage from '@/components/common/CommonPage.vue'
import { useUnsavedGuard } from '@/composables/useUnsavedGuard'

defineOptions({ name: '网站管理' })

// 四个 tab 各自一个 ref: 原来四处(其中一处还是嵌套的)都叫 formRef,
// 后挂载的实例覆盖前面的, handleSave 校验到的永远是最后那个。
// 现在这些表单没有 rules 所以看不出问题, 以后任何一处加必填都会失效
const basicFormRef = ref(null)
const socialFormRef = ref(null)
const otherFormRef = ref(null)
const petFormRef = ref(null)
const form = ref({
  website_avatar: '',
  website_name: '阵、雨的个人博客',
  website_author: '阵、雨',
  website_intro: '往事随风而去',
  website_notice: '博客后端基于 gin、gorm 开发\n博客前端基于 Vue3、TS、NaiveUI 开发\n努力开发中...冲冲冲！加油！',
  website_createtime: '2023-12-27 22:40:22',
  website_record: '鲁ICP备2022040119号',
  qq: '123456789',
  github: 'https://github.com/szluyu99',
  gitee: 'https://gitee.com/szluyu99',
  tourist_avatar: 'https://raw.githubusercontent.com/szluyu99/gin-vue-blog/main/images/config/tourist_avatar.webp',
  user_avatar: 'https://raw.githubusercontent.com/szluyu99/gin-vue-blog/main/images/config/user_avatar.webp',
  article_cover: 'https://raw.githubusercontent.com/szluyu99/gin-vue-blog/main/images/config/default_article_cover.webp',
  // 后端 GetConfigBool 只认 "true" / "false"; 这里用数字时单选一个都不选中,
  // 空配置下点保存还会把 "1" 写回去, 审核开关被悄悄打开
  is_comment_review: 'true',
  is_message_review: 'true',
  is_email_notify: 'false',
  // 桌宠: 前台左下角的小人, 默认开启。下面是它的全部配置, 见「桌宠」标签页
  is_desk_pet: 'true',
  desk_pet_skin: 'girl',
  // Live2D 模型的 model3.json 地址; 素材放在服务器的 live2d 目录, 见 deploy/README.md
  live2d_model: '',
  desk_pet_size: 'm',
  desk_pet_side: 'left',
  desk_pet_mobile: 'collapsed',
  desk_pet_lines: '',
  desk_pet_hitokoto: 'false',
  desk_pet_visitor_skin: 'true',
  // is_email_notice: 0,
  // social_login_list: [],
  // social_url_list: [],
  // is_reward: 0,
  // wechat_qrcode: 'https://dummyimage.com/100x100',
  // alipay_ode: 'https://dummyimage.com/100x100',
})

// Live2D 模型必须是站内路径: 前台 CSP 只放行同源请求, 写 http(s):// 外链只会加载失败,
// 然后悄悄退回看板娘, 站长会以为是素材没放对
const live2dModel = computed(() => String(form.value.live2d_model ?? '').trim())
const live2dInvalid = computed(() => live2dModel.value !== '' && !live2dModel.value.startsWith('/'))
const live2dFeedback = computed(() => {
  if (live2dInvalid.value)
    return '要填站内路径（以 / 开头），比如 /live2d/hiyori/Hiyori.model3.json；外链会被浏览器的 CSP 拦掉'
  if (live2dModel.value === '')
    return '留空或加载失败时，前台自动退回看板娘。运行时和模型需要自己放到服务器的 live2d 目录（授权原因不随项目分发），步骤见 deploy/README.md'
  return '运行时和模型需要自己放到服务器的 live2d 目录（授权原因不随项目分发），步骤见 deploy/README.md'
})

// 台词按行算, 和前台 parseLines 的口径一致: 空行不算
const lineCount = computed(() => String(form.value.desk_pet_lines ?? '').split(/\r?\n/).filter(line => line.trim()).length)

onMounted(async () => {
  fetchData()
})

// 配置没拉下来时不能展示默认表单: 直接点保存会把默认值写回库,
// 站名、简介、审核开关都会被覆盖, 比单纯少显示几项严重得多
const loadError = ref(false)
// 请求在途时同样是默认值: 加载完成前不渲染表单, 也不给保存
const loading = ref(true)
// 保存请求在途时按钮显示 loading 并禁用, 连点不会重复提交同一份配置
const saving = ref(false)

// 一组配置几十项, 改完忘了点「确认」就切走会全丢; 和文章编辑页用同一套提醒。
// 加载失败时不置快照: 表单还是默认值, 不能算成「有改动」
const savedSnapshot = ref('')
const isDirty = computed(() => savedSnapshot.value !== '' && JSON.stringify(form.value) !== savedSnapshot.value)
const { confirmLeave } = useUnsavedGuard(isDirty)
defineExpose({ confirmLeave })

// 成功后以「实际发出去的那份表单」为基准: 请求在途时输入框仍可编辑,
// 读实时表单会把没保存的新内容也记成已保存, 切走时就不再提醒
function markSaved(snapshot = JSON.stringify(form.value)) {
  savedSnapshot.value = snapshot
}

async function fetchData() {
  loadError.value = false
  loading.value = true
  // 以前是裸 await + 直接赋值: 接口失败会产生未捕获的 rejection,
  // 配置表为空时后端返回 {}, 直接赋值又会把表单里的默认值清空
  try {
    const resp = await api.getConfig()
    if (resp.data && Object.keys(resp.data).length) {
      // 合并而不是整体替换: 库里还没有的新配置项(比如新加的开关)要保留默认值,
      // 否则单选一个都不选中
      form.value = { ...form.value, ...resp.data }
    }
    markSaved()
  }
  catch (err) {
    console.error(err)
    loadError.value = true
  }
  finally {
    loading.value = false
  }
}

// 参数是表单实例本身(模板里的 basicFormRef 会自动解包), 不是 ref 对象
function handleSave(formInst) {
  formInst?.validate(async (err) => {
    if (err || saving.value || loading.value) {
      return
    }
    // validation-status 只是红框, 不参与 validate 的结果: 非法地址照样写库,
    // 前台按同源路径加载失败后悄悄退回看板娘, 站长会以为配置已生效
    if (form.value.desk_pet_skin === 'live2d' && live2dInvalid.value) {
      $message.error('Live2D 模型要填站内路径（以 / 开头）')
      return
    }
    saving.value = true
    try {
      const snapshot = JSON.stringify(form.value)
      $loadingBar?.start()
      await api.updateConfig(form.value)
      $loadingBar?.finish()
      $message.success('博客信息更新成功')
      markSaved(snapshot)
    }
    catch {
      $loadingBar?.error()
    }
    finally {
      saving.value = false
    }
  })
}
</script>

<template>
  <CommonPage :show-header="false" show-footer>
    <NAlert v-if="loadError" type="error" class="mb-4" title="站点配置没加载出来">
      <div class="flex items-center justify-between gap-4">
        <span>现在显示的是默认值，直接保存会把线上配置覆盖掉。请重试后再修改。</span>
        <NButton size="small" @click="fetchData">
          重新加载
        </NButton>
      </div>
    </NAlert>
    <div v-else-if="loading" class="text-muted py-16 text-center" role="status">
      站点配置加载中…
    </div>
    <NTabs v-else type="line" animated>
      <NTabPane name="website">
        <template #tab>
          网站信息
        </template>
        <NForm
          ref="basicFormRef"
          label-placement="left"
          label-align="left"
          :label-width="120"
          :model="form"
          class="mt-4 w-[500px]"
        >
          <NFormItem label="网站头像" path="website_avatar">
            <UploadOne
              v-model:preview="form.website_avatar"
              :width="120"
              alt="博主头像"
            />
          </NFormItem>
          <NFormItem label="网站名称" path="website_name">
            <NInput v-model:value="form.website_name" placeholder="请输入网站名称" />
          </NFormItem>
          <NFormItem label="网站作者" path="website_author">
            <NInput v-model:value="form.website_author" placeholder="请输入网站作者" />
          </NFormItem>
          <NFormItem label="网站简介" path="website_intro">
            <NInput v-model:value="form.website_intro" placeholder="请输入网站简介" />
          </NFormItem>
          <NFormItem label="网站创建日期" path="website_createtime">
            <NDatePicker
              v-model:formatted-value="form.website_createtime"
              value-format="yyyy-MM-dd HH:mm:ss"
              type="datetime"
            />
          </NFormItem>
          <NFormItem label="网站公告" path="website_notice">
            <NInput
              v-model:value="form.website_notice"
              type="textarea"
              placeholder="请输入网站公告"
              :autosize="{ minRows: 4, maxRows: 6 }"
            />
          </NFormItem>
          <NFormItem label="网站备案号" path="website_record">
            <NInput v-model:value="form.website_record" placeholder="请输入网站备案号" />
          </NFormItem>
          <!-- TODO: 第三方登录 -->
          <!-- <n-form-item label="第三方登录" path="social_login_list">
            <n-checkbox-group v-model:value="cities">
              <n-space item-style="display: flex;">
                <n-checkbox value="QQ" label="QQ" />
                <n-checkbox value="WeiBo" label="微博" />
                <n-checkbox value="WeChat" label="微信" />
              </n-space>
            </n-checkbox-group>
          </n-form-item> -->
          <NButton type="primary" :loading="saving" :disabled="saving" @click="handleSave(basicFormRef)">
            确认
          </NButton>
        </NForm>
      </NTabPane>
      <NTabPane name="contact">
        <template #tab>
          社交信息
        </template>
        <NForm
          ref="socialFormRef"
          label-placement="left"
          label-align="left"
          :label-width="120"
          :model="form"
          class="mt-4 w-[500px]"
        >
          <NFormItem label="QQ" path="qq">
            <NInput v-model:value="form.qq" placeholder="请输入 QQ" />
          </NFormItem>
          <NFormItem label="Github" path="github">
            <NInput v-model:value="form.github" placeholder="请输入 Github" />
          </NFormItem>
          <NFormItem label="Gitee" path="gitee">
            <NInput v-model:value="form.gitee" placeholder="请输入 Gitee" />
          </NFormItem>
          <NButton type="primary" :loading="saving" :disabled="saving" @click="handleSave(socialFormRef)">
            确认
          </NButton>
        </NForm>
      </NTabPane>
      <NTabPane name="other">
        <template #tab>
          其他设置
        </template>
        <NForm
          ref="otherFormRef"
          label-placement="left"
          label-align="left"
          :label-width="120"
          :model="form"
          class="mt-4"
        >
          <!-- 这里原来又套了一个表单, 只为让两个上传并排。表单嵌表单没有意义,
               而且 ref 重名; 换成普通的 flex 容器 -->
          <div class="flex flex-wrap gap-8">
            <NFormItem label="用户头像" path="user_avatar">
              <UploadOne
                v-model:preview="form.user_avatar"
                :width="120"
                alt="默认用户头像"
              />
            </NFormItem>
            <NFormItem label="游客头像" path="tourist_avatar">
              <UploadOne
                v-model:preview="form.tourist_avatar"
                :width="120"
                alt="游客头像"
              />
            </NFormItem>
          </div>
          <NFormItem label-placement="top" label="文章默认封面" path="article_cover">
            <UploadOne
              v-model:preview="form.article_cover"
              :width="300"
              alt="默认文章封面"
            />
          </NFormItem>
          <!-- 值的含义反着读: is_comment_review = true 表示免审核(直接展示) -->
          <NFormItem label="评论审核" path="is_comment_review">
            <NRadioGroup v-model:value="form.is_comment_review" name="is_comment_review">
              <NRadio value="true">
                关闭(新评论直接展示)
              </NRadio>
              <NRadio value="false">
                开启(需在评论管理里通过)
              </NRadio>
            </NRadioGroup>
          </NFormItem>
          <NFormItem label="留言审核" path="is_message_review">
            <NRadioGroup v-model:value="form.is_message_review" name="is_message_review">
              <NRadio value="true">
                关闭(新留言直接展示)
              </NRadio>
              <NRadio value="false">
                开启(需在留言管理里通过)
              </NRadio>
            </NRadioGroup>
          </NFormItem>
          <!-- 站内通知的补充: 用户关掉页面后也能收到评论/回复提醒 -->
          <NFormItem label="评论邮件提醒" path="is_email_notify">
            <NRadioGroup v-model:value="form.is_email_notify" name="is_email_notify">
              <NRadio value="true">
                开启
              </NRadio>
              <NRadio value="false">
                关闭
              </NRadio>
            </NRadioGroup>
            <template #feedback>
              需要先在 config.yml 配好 SMTP；只发给留了邮箱的接收者
            </template>
          </NFormItem>
          <NButton type="primary" :loading="saving" :disabled="saving" @click="handleSave(otherFormRef)">
            确认
          </NButton>
        </NForm>
      </NTabPane>
      <NTabPane name="pet">
        <template #tab>
          桌宠
        </template>
        <NForm
          ref="petFormRef"
          label-placement="left"
          label-align="left"
          :label-width="120"
          :model="form"
          class="mt-4"
        >
          <NFormItem label="桌宠" path="is_desk_pet">
            <NSwitch
              :value="form.is_desk_pet === 'true'"
              @update:value="v => (form.is_desk_pet = v ? 'true' : 'false')"
            />
            <template #feedback>
              前台的小人，会根据阅读、点赞、评论说话；访客也可以自己隐藏或静音
            </template>
          </NFormItem>
          <NFormItem label="形象" path="desk_pet_skin">
            <NRadioGroup v-model:value="form.desk_pet_skin" name="desk_pet_skin" :disabled="form.is_desk_pet === 'false'">
              <NRadio value="girl">
                看板娘
              </NRadio>
              <NRadio value="cat">
                小猫
              </NRadio>
              <NRadio value="ghost">
                小幽灵
              </NRadio>
              <NRadio value="live2d">
                Live2D
              </NRadio>
            </NRadioGroup>
          </NFormItem>
          <NFormItem
            v-if="form.desk_pet_skin === 'live2d'"
            label="Live2D 模型"
            path="live2d_model"
            :validation-status="live2dInvalid ? 'error' : undefined"
          >
            <NInput v-model:value="form.live2d_model" placeholder="/live2d/hiyori/Hiyori.model3.json" />
            <template #feedback>
              {{ live2dFeedback }}
            </template>
          </NFormItem>
          <NFormItem label="大小" path="desk_pet_size">
            <NRadioGroup v-model:value="form.desk_pet_size" name="desk_pet_size" :disabled="form.is_desk_pet === 'false'">
              <NRadio value="s">
                小
              </NRadio>
              <NRadio value="m">
                中
              </NRadio>
              <NRadio value="l">
                大
              </NRadio>
            </NRadioGroup>
          </NFormItem>
          <NFormItem label="默认位置" path="desk_pet_side">
            <NRadioGroup v-model:value="form.desk_pet_side" name="desk_pet_side" :disabled="form.is_desk_pet === 'false'">
              <NRadio value="left">
                左下角
              </NRadio>
              <NRadio value="right">
                右下角
              </NRadio>
            </NRadioGroup>
            <template #feedback>
              访客拖动过就以访客的位置为准
            </template>
          </NFormItem>
          <NFormItem label="手机端" path="desk_pet_mobile">
            <NRadioGroup v-model:value="form.desk_pet_mobile" name="desk_pet_mobile" :disabled="form.is_desk_pet === 'false'">
              <NRadio value="collapsed">
                收起成按钮(默认)
              </NRadio>
              <NRadio value="hidden">
                不显示
              </NRadio>
              <NRadio value="shown">
                直接显示
              </NRadio>
            </NRadioGroup>
          </NFormItem>
          <NFormItem label="自定义台词" path="desk_pet_lines">
            <NInput
              v-model:value="form.desk_pet_lines"
              type="textarea"
              :autosize="{ minRows: 3, maxRows: 8 }"
              placeholder="一行一句，点桌宠时随机说一句；留空用内置台词"
            />
            <template #feedback>
              已填 {{ lineCount }} 句；最多 50 句，每句超过 60 字会截断
            </template>
          </NFormItem>
          <NFormItem label="偶尔说一言" path="desk_pet_hitokoto">
            <NSwitch
              :value="form.desk_pet_hitokoto === 'true'"
              @update:value="v => (form.desk_pet_hitokoto = v ? 'true' : 'false')"
            />
            <template #feedback>
              打开后点桌宠有时会从 hitokoto.cn 取一句；取不到时仍说本地台词
            </template>
          </NFormItem>
          <NFormItem label="允许访客换装" path="desk_pet_visitor_skin">
            <NSwitch
              :value="form.desk_pet_visitor_skin === 'true'"
              @update:value="v => (form.desk_pet_visitor_skin = v ? 'true' : 'false')"
            />
            <template #feedback>
              打开后桌宠上会出现换装按钮，访客可以在看板娘 / 小猫 / Live2D 之间切换（存本地，不影响其他人）
            </template>
          </NFormItem>
          <NButton type="primary" :loading="saving" :disabled="saving" @click="handleSave(petFormRef)">
            确认
          </NButton>
        </NForm>
      </NTabPane>
    </NTabs>
  </CommonPage>
</template>
