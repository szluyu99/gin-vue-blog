<script setup>
import dayjs from 'dayjs'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import api from '@/api'
import BannerPage from '@/components/BannerPage.vue'
import LoadFailed from '@/components/ui/LoadFailed.vue'
import UEmpty from '@/components/ui/UEmpty.vue'
import { hasReadHistory } from '@/composables/useReadHistory'
import { resetSkipUnsavedGuard, skipUnsavedGuard, useUnsavedGuard } from '@/composables/useUnsavedGuard'

import { useAppStore, useUserStore } from '@/store'
import { isCapsLockOn } from '@/utils/capsLock'
import { latestOnly } from '@/utils/latest'
import { FIELD_LIMITS } from '@/utils/limits'
import UploadOne from './UploadOne.vue'

const appStore = useAppStore()
const userStore = useUserStore()
const router = useRouter()

// 让浏览器的密码管理器 / 自动填充知道每个框是干什么的
const PROFILE_AUTOCOMPLETE = {
  nickname: 'nickname',
  website: 'url',
  intro: 'off',
  email: 'email',
}
// 与后端 user_info 的列宽一致 (昵称 30 / 网站 255 / 简介 255 / 邮箱 50)
const PROFILE_MAX_LENGTH = {
  nickname: FIELD_LIMITS.nickname,
  website: FIELD_LIMITS.website,
  intro: FIELD_LIMITS.intro,
  email: FIELD_LIMITS.username,
}
const PASSWORD_AUTOCOMPLETE = {
  old_password: 'current-password',
  new_password: 'new-password',
  confirm: 'new-password',
}

const form = reactive({
  // 取原始值而不是 avatar getter: getter 在没有头像时会退回默认图,
  // 保存表单就把默认头像的地址写进库里了
  avatar: userStore.userInfo.avatar ?? '',
  nickname: userStore.nickname,
  intro: userStore.intro,
  website: userStore.website,
  email: userStore.email,
})

// 我的收藏: 按收藏时间倒序, 只含公开文章; 一次 20 条, 多了用「加载更多」
const FAV_PAGE_SIZE = 20
const favorites = ref([])
// 搜索收藏: 按文章标题 / 摘要过滤, 不写地址栏
const favInput = ref('')
const favKeyword = ref('')
const favTotal = ref(0)
const favPage = ref(0)
const favLoading = ref(false)
// 收藏接口失败不能显示成「还没有收藏」
const favError = ref(false)
// 「加载更多」失败只影响追加那一段: 已加载的收藏留着, 在原按钮位置给出重试
const favMoreError = ref(false)
const hasMoreFavorites = computed(() => favorites.value.length < favTotal.value)

// 收藏按月份分组: 列表是按收藏时间倒序的, 只加小标题不打乱顺序。
// 收藏多了以后一条条日期扫下来很难找, 月份标题能把长列表切成几段
const favoriteGroups = computed(() => {
  const groups = []
  for (const item of favorites.value) {
    const date = dayjs(item.favorited_at ?? item.created_at)
    const key = date.format('YYYY-MM')
    let group = groups[groups.length - 1]
    if (!group || group.key !== key) {
      group = { key, label: date.format('YYYY 年 M 月'), items: [] }
      groups.push(group)
    }
    group.items.push(item)
  }
  return groups
})

// 只认最新一次收藏请求: 换账号后旧账号晚回来的响应
// 不能写进新账号的列表, 否则 B 看到的是 A 的收藏, 而且不会再自动纠正
const latestFavorites = latestOnly()
// 在列表里直接移出收藏, 不用点进每篇文章
const removingFav = reactive(new Set())

async function removeFavorite(item) {
  if (removingFav.has(item.id)) {
    return
  }
  removingFav.add(item.id)
  try {
    await api.removeFavorite(item.id)
    favorites.value = favorites.value.filter(entry => entry.id !== item.id)
    favTotal.value = Math.max(0, favTotal.value - 1)
    window.$message?.success('已移出收藏')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    removingFav.delete(item.id)
  }
}

async function loadFavorites(append = false) {
  // 「加载更多」按旧分页追加, 在途时不能重入; 重新拉第一页 (搜索 / 清除搜索)
  // 则必须能打断在途请求, 否则旧请求把 favLoading 占着, 新搜索结果被静默丢掉
  if (append && favLoading.value)
    return
  // 每次拉第一页都作废前面的请求, 旧响应不能再写回列表
  const isLatest = latestFavorites()
  favLoading.value = true
  if (!append) {
    favError.value = false
    favMoreError.value = false
  }
  const page = append ? favPage.value + 1 : 1
  try {
    const params = { page_num: page, page_size: FAV_PAGE_SIZE }
    if (favKeyword.value) {
      params.keyword = favKeyword.value
    }
    const resp = await api.getFavorites(params)
    if (!isLatest()) {
      return
    }
    const list = resp.data?.page_data ?? []
    favPage.value = page
    favTotal.value = resp.data?.total ?? list.length
    favorites.value = append ? [...favorites.value, ...list] : list
    favMoreError.value = false
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    console.error(err)
    favError.value = true
    if (append) {
      favMoreError.value = true
    }
  }
  finally {
    if (isLatest()) {
      favLoading.value = false
    }
  }
}

// 搜索收藏: 重置分页和列表, 按新关键字拉第一页
function handleFavSearch() {
  favKeyword.value = favInput.value.trim()
  favPage.value = 0
  favorites.value = []
  favTotal.value = 0
  loadFavorites()
}

function clearFavSearch() {
  favInput.value = ''
  if (!favKeyword.value) {
    return
  }
  favKeyword.value = ''
  favPage.value = 0
  favorites.value = []
  favTotal.value = 0
  loadFavorites()
}

// 换账号时作废在途请求并清空列表: 只清数据的话,
// 新账号的加载会被 favLoading 挡掉, 旧响应随后又把 A 的收藏写回来
function clearFavorites() {
  latestFavorites()
  favLoading.value = false
  favorites.value = []
  favTotal.value = 0
  favPage.value = 0
  favKeyword.value = ''
  favInput.value = ''
  favError.value = false
  favMoreError.value = false
}

// 用户信息没拉下来时不能继续用一份空表单, 也不能误以为没登录直接跳首页
const profileError = ref(false)
// 资料还没拿到时表单是空壳: 不允许提交, 也不渲染空表单
const profileLoading = ref(false)
const profileReady = ref(false)
// 当前表单 / 收藏属于哪个账号: 换账号后必须清掉, 否则 A 的数据会被提交到 B
let loadedUserId = ''

// 只认最新一次资料请求, 并且离开页面后一律作废:
// 否则慢回来的响应会把已经离开 / 已登出的页面再 push 一次首页,
// 抢掉用户这时的导航
const latestProfile = latestOnly()

async function initPage() {
  const isLatest = latestProfile()
  profileLoading.value = true
  try {
    await userStore.getUserInfo()
  }
  catch (err) {
    if (!isLatest()) {
      return
    }
    console.error(err)
    // 没拿到资料就留在本页重试; 空表单提交只会把昵称 / 头像 / 简介清成默认值
    profileError.value = true
    return
  }
  finally {
    if (isLatest()) {
      profileLoading.value = false
    }
  }
  if (!isLatest()) {
    return
  }
  if (!userStore.userId) {
    router.push('/')
    return
  }
  profileError.value = false
  // form 是在 setup 阶段拷的一次性快照, getUserInfo 返回后必须重新同步,
  // 否则页面显示默认头像和空表单, 只改昵称提交还会把头像/简介/网站清空
  Object.assign(form, {
    avatar: userStore.userInfo.avatar ?? '',
    nickname: userStore.nickname,
    intro: userStore.intro,
    website: userStore.website,
    email: userStore.email,
  })
  profileReady.value = true
  loadedUserId = userStore.userId
  markSaved()
  loadFavorites()
}

// 这个页面的表单和收藏属于某个账号: 会话失效后在弹框里重新登录,
// 页面不会重新挂载, 不清掉的话显示的还是上一个账号的资料和收藏,
// 直接点「修改」会把 A 的昵称 / 头像 / 简介写进 B
watch(() => userStore.userId, (id) => {
  if (id === loadedUserId) {
    return
  }
  if (!id) {
    // 退出登录 / 会话失效: 这个页面只属于登录用户。
    // 登录态已经清掉, 离开时不能再弹「未保存的修改」—— 取消的话会停在
    // 已登出但表单还在、保存必然 401 的半截状态; 和 AppHeader 的退出流程一致
    latestProfile()
    loadedUserId = ''
    profileReady.value = false
    skipUnsavedGuard()
    // 导航期间保持跳过标记, 离开完成后复位; 用 Promise.resolve 兼容测试里返回 undefined 的 push
    Promise.resolve(router.push('/')).finally(resetSkipUnsavedGuard)
    return
  }
  // 首次加载中已经会把表单同步成当前账号, 不重复请求
  if (profileLoading.value) {
    return
  }
  profileReady.value = false
  clearFavorites()
  initPage()
})

onMounted(initPage)
// 离开页面后晚到的资料响应不能再改状态或跳首页
onBeforeUnmount(() => latestProfile())

// 保存中: 连点「修改」/「修改密码」以前会重复提交, 密码那一次还会因为
// 旧密码已被换掉而报错, 看起来像修改失败
const profileSaving = ref(false)
const passwordSaving = ref(false)

async function updateUserInfo() {
  // 资料还没加载出来时表单是空的, 提交等于把昵称 / 头像 / 简介都清掉
  if (profileSaving.value || !profileReady.value) {
    return
  }
  profileSaving.value = true
  try {
    // 邮箱是登录账号, 后端不支持修改; 跟着提交只会让人以为改成功了
    const payload = { ...form }
    delete payload.email
    await api.updateUser(payload)
    window.$message?.success('修改成功!')
    // 更新成功就以当前表单为新基准; 后面刷新资料失败也不该一直提示「有未保存的修改」
    markSaved()
    // 等资料刷新完再放开按钮, 免得刚保存完看到的还是旧昵称/头像;
    // 刷新失败不再弹错误 (保存已经成功), 页面保留刚提交的表单值
    await userStore.getUserInfo({ silent: true })
  }
  catch (err) {
    console.error(err)
  }
  finally {
    profileSaving.value = false
  }
}

// 修改密码
const pwd = reactive({
  old_password: '',
  new_password: '',
  confirm: '',
})
// 三格密码共用一个「显示 / 隐藏」: 手机上输错看不见, 只能删掉重来
const showPassword = ref(false)
// 三格共用一个大写锁定提示: 任何一格检测到就提示, 免得逐格判断
const capsLock = ref(false)

// 未保存提醒: 资料和改密都是手填的, 切菜单 / 关页签前提醒一句。
// 改密只要填过任何一格就算有输入; 改成功后会清空 (并直接退出登录), 不会误拦
const savedInfo = ref('')
function infoSnapshot() {
  return JSON.stringify({
    avatar: form.avatar ?? '',
    nickname: form.nickname ?? '',
    intro: form.intro ?? '',
    website: form.website ?? '',
  })
}
function markSaved() {
  savedInfo.value = infoSnapshot()
}
const isDirty = computed(() =>
  (savedInfo.value !== '' && infoSnapshot() !== savedInfo.value)
  || !!(pwd.old_password || pwd.new_password || pwd.confirm),
)
const { confirmLeave } = useUnsavedGuard(isDirty)
defineExpose({ confirmLeave })

async function updatePassword() {
  if (passwordSaving.value) {
    return
  }
  if (!pwd.old_password || !pwd.new_password) {
    window.$message?.warning('请填写旧密码和新密码')
    return
  }
  if (pwd.new_password.length < 4 || pwd.new_password.length > 20) {
    window.$message?.warning('新密码需要 4-20 位')
    return
  }
  if (pwd.new_password !== pwd.confirm) {
    window.$message?.warning('两次输入的新密码不一致')
    return
  }

  passwordSaving.value = true
  try {
    await api.changePassword({
      old_password: pwd.old_password,
      new_password: pwd.new_password,
    })
    window.$notify?.success('密码已修改，请用新密码重新登录')
    pwd.old_password = ''
    pwd.new_password = ''
    pwd.confirm = ''
    // 后端把该用户所有 token 都撤销了, 本地也按退出处理
    userStore.resetLoginState()
    appStore.setLoginFlag(true)
    router.push('/')
  }
  catch (err) {
    console.error(err)
  }
  finally {
    passwordSaving.value = false
  }
}
</script>

<template>
  <BannerPage label="user" title="个人中心" card>
    <LoadFailed v-if="profileError" :loading="profileLoading" title="个人信息没加载出来" @retry="initPage" />
    <div v-else-if="profileLoading && !profileReady" class="py-10 text-center color-muted">
      加载中…
    </div>
    <template v-else>
      <p class="mb-6 text-xl font-bold">
        基本信息
      </p>
      <!-- 用 form 包住字段和按钮: 在任意输入框里按回车就能保存,
         浏览器的密码管理器也按一次表单提交来识别 -->
      <form novalidate @submit.prevent="updateUserInfo">
        <div class="grid grid-cols-12 gap-4">
          <!-- 手机上头像单独占一行: 和表单并排时只给输入框留下 217px,
           网址 / 简介写长一点就被截在框里看不全 -->
          <div class="col-span-12 f-c-c sm:col-span-4">
            <UploadOne v-model:preview="form.avatar" />
          </div>
          <div class="col-span-12 min-w-0 lg:col-span-7 sm:col-span-8">
            <div class="my-6 space-y-3">
              <label
                v-for="item of [
                  { label: '昵称', key: 'nickname' },
                  { label: '个人网站', key: 'website' },
                  { label: '简介', key: 'intro' },
                  { label: '邮箱', key: 'email' },
                ]" :key="item.label"
                class="block"
              >
                <span class="mb-2 block">
                  {{ item.label }}
                </span>
                <input
                  v-model="form[item.key]" required :maxlength="PROFILE_MAX_LENGTH[item.key]" :placeholder="`请输入${item.label}`"
                  :readonly="item.key === 'email'"
                  :autocomplete="PROFILE_AUTOCOMPLETE[item.key]"
                  :aria-describedby="item.key === 'email' ? 'user-email-hint' : undefined"
                  class="block w-full border-0 rounded-md p-2 text-main shadow-sm outline-none ring-1 ring-line ring-inset read-only:bg-surface-soft placeholder:text-muted read-only:text-muted focus:ring-2 focus:ring-emerald"
                >
                <span v-if="item.key === 'email'" id="user-email-hint" class="mt-1 block text-xs text-muted">
                  邮箱是登录账号，暂不支持修改
                </span>
              </label>
            </div>
            <button
              type="submit"
              class="the-button mt-2 disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="profileSaving || !profileReady"
            >
              {{ profileSaving ? '保存中…' : !profileReady ? '加载中…' : '修改' }}
            </button>
          </div>
          <div class="col-span-0 lg:col-span-1" />
        </div>
      </form>

      <form class="mt-12 max-w-[600px]" novalidate @submit.prevent="updatePassword">
        <p class="mb-6 flex flex-wrap items-center justify-between gap-2 text-xl font-bold">
          修改密码
          <button
            type="button"
            class="text-sm text-muted font-normal transition-colors hover:text-main"
            :aria-pressed="showPassword"
            @click="showPassword = !showPassword"
          >
            {{ showPassword ? '隐藏密码' : '显示密码' }}
          </button>
        </p>
        <div class="space-y-3">
          <label
            v-for="item of [
              { label: '旧密码', key: 'old_password' },
              { label: '新密码', key: 'new_password' },
              { label: '确认新密码', key: 'confirm' },
            ]" :key="item.key"
            class="block"
          >
            <span class="mb-2 block">
              {{ item.label }}
            </span>
            <input
              v-model="pwd[item.key]" :type="showPassword ? 'text' : 'password'" required :maxlength="FIELD_LIMITS.password"
              :autocomplete="PASSWORD_AUTOCOMPLETE[item.key]"
              :placeholder="`请输入${item.label}`"
              class="block w-full border-0 rounded-md p-2 text-main shadow-sm outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-emerald"
              @keydown="capsLock = isCapsLockOn($event)"
              @keyup="capsLock = isCapsLockOn($event)"
              @blur="capsLock = false"
            >
          </label>
        </div>
        <p v-if="capsLock" class="mt-2 text-xs text-amber-600 dark:text-amber-400" role="status">
          大写锁定已开启
        </p>
        <p class="mt-2 text-xs color-muted">
          修改成功后所有设备都需要用新密码重新登录。
        </p>
        <button
          type="submit"
          class="the-button mt-4 disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="passwordSaving"
        >
          {{ passwordSaving ? '修改中…' : '修改密码' }}
        </button>
      </form>

      <!-- 我的收藏 -->
      <div class="mt-12 max-w-[760px]">
        <h2 class="mb-6 flex flex-wrap items-center justify-between gap-2 text-xl font-bold">
          我的收藏
          <!-- 评论 / 点赞列表单独成页; 稍后读和阅读历史在本地, 也在这里给个入口 -->
          <span class="flex gap-4 text-sm font-normal">
            <RouterLink to="/my/comments" class="text-primary hover:underline">
              我的评论
            </RouterLink>
            <RouterLink to="/my/likes" class="text-primary hover:underline">
              我赞过的
            </RouterLink>
            <RouterLink to="/later" class="text-primary hover:underline">
              稍后读
            </RouterLink>
          </span>
        </h2>
        <form class="mb-4 flex flex-wrap gap-2" role="search" @submit.prevent="handleFavSearch">
          <input
            v-model="favInput"
            type="search"
            class="block max-w-sm w-full border-0 rounded-full bg-surface px-4 py-2 text-main outline-none ring-1 ring-line ring-inset placeholder:text-muted focus:ring-2 focus:ring-primary/60"
            placeholder="搜索收藏的标题或摘要..."
            aria-label="搜索收藏的标题或摘要"
            autocomplete="off"
          >
          <button type="submit" class="btn-primary shrink-0 px-4 py-2">
            搜索
          </button>
          <button
            v-if="favKeyword"
            type="button"
            class="shrink-0 px-2 text-sm text-primary hover:underline"
            @click="clearFavSearch"
          >
            清除
          </button>
        </form>
        <p v-if="favLoading" class="text-sm color-muted">
          加载中…
        </p>
        <LoadFailed
          v-else-if="favError && !favorites.length" class="text-left"
          title="收藏没加载出来" @retry="loadFavorites()"
        />
        <UEmpty
          v-else-if="!favorites.length"
          icon="i-mdi:heart-outline" :title="favKeyword ? '没有找到匹配的收藏' : '还没有收藏的文章'"
          :description="favKeyword ? '换个关键字，或清除搜索看看全部收藏。' : '在文章页点「收藏」，之后就能在这里找到。'"
          compact
        />
        <div v-if="favorites.length" class="space-y-6">
          <section v-for="group in favoriteGroups" :key="group.key">
            <h3 class="mb-1 text-xs color-muted font-bold tracking-wide">
              {{ group.label }}
            </h3>
            <ul class="divide-y divide-line">
              <li v-for="item in group.items" :key="item.id" class="flex items-center gap-2 py-3">
                <RouterLink :to="`/article/${item.id}`" class="group min-w-0 flex flex-1 items-baseline gap-3">
                  <span class="shrink-0 text-xs color-muted tabular-nums">
                    {{ dayjs(item.favorited_at ?? item.created_at).format('YYYY-MM-DD') }}
                  </span>
                  <span class="font-heading min-w-0 flex-1 truncate font-medium transition-colors group-hover:text-primary">
                    {{ item.title }}
                  </span>
                  <span
                    v-if="hasReadHistory(item.id)"
                    class="shrink-0 rounded-full bg-primary/8 px-2 text-xs text-primary"
                  >
                    已读
                  </span>
                  <span class="i-mdi:chevron-right shrink-0 color-muted" />
                </RouterLink>
                <button
                  type="button"
                  class="shrink-0 text-xs color-muted transition-colors hover:color-red disabled:opacity-60"
                  :disabled="removingFav.has(item.id)"
                  :aria-label="`移出收藏：${item.title}`"
                  @click="removeFavorite(item)"
                >
                  {{ removingFav.has(item.id) ? '移出中…' : '移出' }}
                </button>
              </li>
            </ul>
          </section>
        </div>
        <div v-if="hasMoreFavorites" class="mt-4 text-center">
          <p v-if="favMoreError && !favLoading" class="mb-1 text-xs color-muted">
            还有 {{ favTotal - favorites.length }} 篇没加载出来
          </p>
          <button type="button" class="text-sm text-primary hover:underline" :disabled="favLoading" @click="loadFavorites(true)">
            {{ favLoading ? '加载中…' : favMoreError ? '点击重试' : `加载更多（还有 ${favTotal - favorites.length} 篇）` }}
          </button>
        </div>
      </div>
    </template>
  </BannerPage>
</template>
