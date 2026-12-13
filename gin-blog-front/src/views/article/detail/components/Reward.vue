<script setup>
import { computed, ref, watch } from 'vue'
import api from '@/api'
import { capabilities } from '@/data'
import { useAppStore, useUserStore } from '@/store'
import { petEmit } from '@/utils/pet'

const { articleId, likeCount } = defineProps({
  articleId: Number,
  likeCount: Number,

})

const [userStore, appStore] = [useUserStore(), useAppStore()]

// 点赞数量
const count = ref(likeCount)
// * 监听父组件传来的 likeCount, 不能直接用 props 中的值初始化 ref 变量
watch(() => likeCount, newVal => count.value = newVal)

// 请求进行中: 点赞是切换语义, 连点会点了又取消, 计数却加两次
const liking = ref(false)

async function likeArticle() {
  // 判断是否登录: 登录成功后自动把这次点赞补上, 不用用户回来再点一次
  if (!userStore.loggedIn) {
    appStore.setAfterLogin(() => likeArticle())
    appStore.setLoginFlag(true)
    return
  }
  if (liking.value) {
    return
  }
  liking.value = true
  // 请求在途时退出登录 / token 过期: 响应回来时账号已经换了, 不能再改计数和点赞集合。
  // 用登录代际而不是 userId: 资料还没回来时 userId 是 '', 会把成功的点赞当成换账号丢掉
  const epoch = userStore.authEpoch
  try {
    await api.saveLikeArticle(articleId)
    if (epoch !== userStore.authEpoch || !userStore.loggedIn) {
      return
    }
    // 判断是否点赞
    if (userStore.articleLikeSet.includes(articleId)) {
      count.value--
      window.$message?.info('已取消')
      petEmit('unlike')
    }
    else {
      count.value++
      window.$message?.success('已点赞')
      petEmit('like')
    }
    // 维护全局状态中的点赞 Set
    userStore.articleLike(articleId)
  }
  catch (err) {
    console.error(err)
  }
  finally {
    liking.value = false
  }
}

// 判断当前用户是否点赞过该文章
const isLike = computed(() => userStore.articleLikeSet.includes(articleId))

function rewardArticle() {
  window.$message?.info('暂时不支持打赏功能')
}
</script>

<template>
  <div class="f-c-c space-x-4">
    <!-- 未点赞用主题色而不是灰: 灰色看着像禁用, 实际是可点的。
         已点赞换成强调色, 和站内其他"已激活"状态一致。

         底色写在静态 class 里、已点赞用 !important 覆盖, 不写成
         `isLike ? 'bg-accent' : 'bg-primary'` —— 那样只要 bg-accent 这条 CSS 没生成
         (比如加 accent token 之前启动的 dev server), 按钮就变成白字透明底, 直接消失。
         这么写最差也只是保持蓝色。!important 也免得和 bg-primary 比生成顺序 -->
    <!-- 点赞要后端记账, 静态站不显示; 打赏只是展示二维码, 照常可用 -->
    <button
      v-if="capabilities.reaction"
      class="w-[110px] f-c-c rounded-full bg-primary py-1.5 text-sm text-on-primary transition-300 hover:opacity-85"
      :class="[isLike && '!bg-accent !text-on-accent', (!articleId || liking) && 'cursor-not-allowed opacity-60']"
      :disabled="!articleId || liking"
      :aria-pressed="isLike"
      :aria-busy="liking"
      @click="likeArticle"
    >
      <span class="i-mdi:thumb-up mr-1" /> {{ liking ? '处理中…' : `点赞 ${count}` }}
    </button>
    <!-- 打赏是次要动作, 用描边区分主次 -->
    <button
      class="w-[110px] f-c-c border-1 border-primary rounded-full py-1.5 text-sm text-primary transition-300 hover:bg-primary hover:text-on-primary"
      @click="rewardArticle"
    >
      <span class="i-mdi:qrcode mr-1" /> 打赏
    </button>
  </div>
</template>
